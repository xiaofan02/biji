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

class SSHAgent:
    def __init__(self):
        self.client = None
        self.channel = None
        self.sftp = None
        self.output_lock = threading.Lock()
        self.sftp_lock = threading.Lock()

    def reply(self, message):
        with self.output_lock:
            print(json.dumps(message), flush=True)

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

    def connect(self, host, port, username, password=None, private_key_path=None, passphrase=None):
        """Connect to SSH server and request shell"""
        try:
            print(json.dumps({"type": "debug", "msg": f"Connecting to {username}@{host}:{port}"}), flush=True)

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

            print(json.dumps({"type": "debug", "msg": "Connected, requesting shell"}), flush=True)

            # Request interactive shell
            self.channel = self.client.invoke_shell(term='xterm-256color', width=120, height=30)
            self.channel.settimeout(0.0)  # Non-blocking

            print(json.dumps({"type": "connected"}), flush=True)

            # Start read thread
            self._start_read_thread()

        except Exception as e:
            print(json.dumps({"type": "error", "msg": f"Connection failed: {str(e)}"}), flush=True)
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
                            print(json.dumps({"type": "data", "data": data.decode('utf-8', errors='replace')}), flush=True)
                    else:
                        time.sleep(0.05)
                except socket.timeout:
                    time.sleep(0.05)
                except Exception as e:
                    break

            print(json.dumps({"type": "closed"}), flush=True)

        thread = threading.Thread(target=read_loop, daemon=True)
        thread.start()

    def write(self, data):
        """Write to shell"""
        if self.channel and not self.channel.closed:
            try:
                self.channel.send(data.encode('utf-8'))
            except Exception as e:
                print(json.dumps({"type": "error", "msg": f"Write error: {str(e)}"}), flush=True)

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

                elif cmd['type'] in ('sftp-list', 'sftp-upload', 'sftp-download'):
                    threading.Thread(target=agent.sftp_request, args=(cmd,), daemon=True).start()

            except json.JSONDecodeError:
                continue
            except Exception as e:
                print(json.dumps({"type": "error", "msg": str(e)}), flush=True)

    except KeyboardInterrupt:
        agent.close()
    except Exception as e:
        print(json.dumps({"type": "error", "msg": f"Fatal: {str(e)}"}), flush=True)
        agent.close()

if __name__ == '__main__':
    main()
