#!/usr/bin/env python3
"""
SSH Agent for Biji - Handles SSH connections via paramiko
Direct shell interaction with proper PTY support
"""
import sys
import json
import paramiko
import socket
import threading
import time
import os
import stat
import hashlib
import uuid
from ssh_tunnel import TunnelManager
from ssh_monitor import sample

class SSHAgent:
    def __init__(self):
        self.client = None
        self.channel = None
        self.sftp = None
        self.output_lock = threading.Lock()
        self.sftp_lock = threading.Lock()
        self.tunnels = None
        self.previous = None
        self.monitor_lock = threading.Lock()

    def monitor(self, request_id):
        try:
            with self.monitor_lock:
                metrics, self.previous = sample(self.client, self.previous)
            self.reply(dict(type='monitor-result', requestId=request_id, result=metrics))
        except Exception as exc:
            self.reply(dict(type='monitor-result', requestId=request_id,
                            error='无法采集 Linux 指标，请检查 SSH 执行权限。' + str(exc)))

    def reply(self, message):
        with self.output_lock:
            print(json.dumps(message), flush=True)

    def read_text(self, path):
        attrs = self.sftp.lstat(path)
        if not stat.S_ISREG(attrs.st_mode):
            raise ValueError('仅支持普通文件，不支持软链接')
        with self.sftp.open(path, 'rb') as stream:
            data = stream.read(524289)
        if len(data) > 524288 or b'\0' in data:
            raise ValueError('仅支持 512 KiB 以内的 UTF-8 文本')
        return {'text': data.decode('utf-8'), 'version': hashlib.sha256(data).hexdigest()}

    def save_text(self, path, command):
        data = command['text'].encode('utf-8')
        if len(data) > 524288 or b'\0' in data:
            raise ValueError('仅支持 512 KiB 以内的 UTF-8 文本')
        attrs = self.sftp.lstat(path)
        tmp = path + '.moqi-' + uuid.uuid4().hex
        created = False
        try:
            with self.sftp.open(tmp, 'wx') as stream:
                created = True
                self.sftp.chmod(tmp, 0o600)
                stream.write(data)
            if self.read_text(path)['version'] != command['version']:
                raise ValueError('远程文件已修改，请先复制草稿并重新打开文件')
            self.sftp.chmod(tmp, attrs.st_mode & 0o777)
            self.sftp.posix_rename(tmp, path)
            created = False
            return {'version': hashlib.sha256(data).hexdigest()}
        finally:
            if created:
                self.sftp.remove(tmp)

    def sftp_request(self, command):
        request_id = command.get('requestId')
        try:
            with self.sftp_lock:
                if not self.client:
                    raise RuntimeError('SSH 未连接')
                if self.sftp is None:
                    self.sftp = self.client.open_sftp()
                operation = command['type']
                path = command.get('path') or '.'
                if operation == 'sftp-list':
                    folder = self.sftp.normalize(path)
                    entries = []
                    for item in self.sftp.listdir_attr(folder):
                        entries.append({'name': item.filename, 'directory': stat.S_ISDIR(item.st_mode),
                                        'size': item.st_size or 0, 'modified': item.st_mtime or 0})
                    entries.sort(key=lambda item: (not item['directory'], item['name'].lower()))
                    result = {'path': folder, 'entries': entries}
                elif operation == 'sftp-read':
                    result = self.read_text(path)
                elif operation == 'sftp-save':
                    result = self.save_text(path, command)
                elif operation == 'sftp-upload':
                    local_path = command['localPath']
                    remote_path = folder_join(path, os.path.basename(local_path))
                    self.sftp.put(local_path, remote_path)
                    result = {'path': remote_path}
                elif operation == 'sftp-download':
                    self.sftp.get(path, command['localPath'])
                    result = {'path': command['localPath']}
                else:
                    raise ValueError('未知 SFTP 操作')
            self.reply({'type': 'sftp-result', 'requestId': request_id, 'result': result})
        except Exception as exc:
            self.reply({'type': 'sftp-result', 'requestId': request_id, 'error': str(exc)})

    def tunnel_request(self, command):
        request_id = command.get('requestId')
        try:
            if self.tunnels is None:
                raise RuntimeError('SSH 未连接')
            if command['type'] == 'tunnel-start':
                result = self.tunnels.start(command['localPort'], command['remoteHost'], command['remotePort'])
            elif command['type'] == 'tunnel-stop':
                self.tunnels.stop(command['tunnelId'])
                result = {'id': command['tunnelId']}
            else:
                raise ValueError('未知转发操作')
            self.reply({'type': 'tunnel-result', 'requestId': request_id, 'result': result})
        except Exception as exc:
            self.reply({'type': 'tunnel-result', 'requestId': request_id, 'error': str(exc)})

    def connect(self, host, port, username, password=None, private_key_path=None, passphrase=None):
        """Connect to SSH server and request shell"""
        try:
            self.reply({"type": "debug", "msg": f"Connecting to {username}@{host}:{port}"})

            self.client = paramiko.SSHClient()
            self.client.set_missing_host_key_policy(paramiko.AutoAddPolicy())

            # Prepare key
            pkey = None
            if private_key_path:
                try:
                    if passphrase:
                        pkey = paramiko.RSAKey.from_private_key_file(private_key_path, password=passphrase)
                    else:
                        pkey = paramiko.RSAKey.from_private_key_file(private_key_path)
                except:
                    try:
                        if passphrase:
                            pkey = paramiko.Ed25519Key.from_private_key_file(private_key_path, password=passphrase)
                        else:
                            pkey = paramiko.Ed25519Key.from_private_key_file(private_key_path)
                    except:
                        pass

            # Connect
            self.client.connect(
                hostname=host,
                port=int(port),
                username=username,
                password=password,
                pkey=pkey,
                look_for_keys=False,
                allow_agent=False,
                timeout=15,
                disabled_algorithms={'pubkeys': [], 'keys': []}
            )
            self.tunnels = TunnelManager(self.client.get_transport())

            self.reply({"type": "debug", "msg": "Connected, requesting shell"})

            # Request interactive shell
            self.channel = self.client.invoke_shell(term='xterm-256color', width=120, height=30)
            self.channel.settimeout(0.0)  # Non-blocking

            self.reply({"type": "connected"})

            # Start read thread
            self._start_read_thread()

        except Exception as e:
            self.reply({"type": "error", "msg": f"Connection failed: {str(e)}"})
            raise

    def _start_read_thread(self):
        """Read from channel in background"""
        def read_loop():
            while self.channel and not self.channel.closed:
                try:
                    # Non-blocking read with small timeout
                    if self.channel.recv_ready():
                        data = self.channel.recv(4096)
                        if data:
                            self.reply({"type": "data", "data": data.decode('utf-8', errors='replace')})
                    else:
                        time.sleep(0.05)
                except socket.timeout:
                    time.sleep(0.05)
                except Exception as e:
                    break

            self.reply({"type": "closed"})

        thread = threading.Thread(target=read_loop, daemon=True)
        thread.start()

    def write(self, data):
        """Write to shell"""
        if self.channel and not self.channel.closed:
            try:
                self.channel.sendall(data.encode('utf-8'))
            except Exception as e:
                self.reply({"type": "error", "msg": f"Write error: {str(e)}"})

    def resize(self, cols, rows):
        """Resize shell"""
        if self.channel and not self.channel.closed:
            try:
                self.channel.resize_pty(cols, rows)
            except:
                pass

    def close(self):
        """Close connection"""
        try:
            if self.tunnels:
                self.tunnels.close()
            if self.sftp:
                self.sftp.close()
            if self.channel:
                self.channel.close()
            if self.client:
                self.client.close()
        except:
            pass

def folder_join(folder, name):
    return folder.rstrip('/') + '/' + name

def main():
    agent = SSHAgent()

    try:
        for line in sys.stdin:
            try:
                cmd = json.loads(line.strip())

                if cmd['type'] == 'connect':
                    agent.connect(
                        host=cmd['host'],
                        port=cmd.get('port', 22),
                        username=cmd['username'],
                        password=cmd.get('password'),
                        private_key_path=cmd.get('privateKeyPath'),
                        passphrase=cmd.get('passphrase')
                    )

                elif cmd['type'] == 'write':
                    agent.write(cmd['data'])

                elif cmd['type'] == 'resize':
                    agent.resize(cmd['cols'], cmd['rows'])

                elif cmd['type'] == 'close':
                    agent.close()
                    break

                elif cmd['type'] in ('sftp-list', 'sftp-upload', 'sftp-download', 'sftp-read', 'sftp-save'):
                    threading.Thread(target=agent.sftp_request, args=(cmd,), daemon=True).start()

                elif cmd['type'] == 'monitor':
                    threading.Thread(target=agent.monitor, args=(cmd['requestId'],), daemon=True).start()

                elif cmd['type'] in ('tunnel-start', 'tunnel-stop'):
                    threading.Thread(target=agent.tunnel_request, args=(cmd,), daemon=True).start()

            except json.JSONDecodeError:
                continue
            except Exception as e:
                agent.reply({"type": "error", "msg": str(e)})

    except KeyboardInterrupt:
        agent.close()
    except Exception as e:
        agent.reply({"type": "error", "msg": f"Fatal: {str(e)}"})
        agent.close()

if __name__ == '__main__':
    main()
