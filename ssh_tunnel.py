"""Local-only SSH TCP forwarding owned by one SSH session."""
import select
import socketserver
import threading
import uuid


class _LocalServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


class TunnelManager:
    def __init__(self, transport):
        self.transport = transport
        self.servers = {}
        self.lock = threading.Lock()

    def start(self, local_port, remote_host, remote_port):
        local_port = int(local_port)
        remote_port = int(remote_port)
        remote_host = str(remote_host).strip()
        if not 1 <= local_port <= 65535 or not 1 <= remote_port <= 65535:
            raise ValueError('端口必须介于 1 到 65535')
        if not remote_host or len(remote_host) > 253 or any(ch.isspace() for ch in remote_host):
            raise ValueError('目标主机名无效')
        if not self.transport or not self.transport.is_active():
            raise RuntimeError('SSH 连接已断开')

        transport = self.transport

        class Handler(socketserver.BaseRequestHandler):
            def handle(self):
                channel = None
                try:
                    channel = transport.open_channel(
                        'direct-tcpip', (remote_host, remote_port), self.client_address
                    )
                    if channel is None:
                        return
                    while True:
                        readable, _, _ = select.select([self.request, channel], [], [], 1)
                        if self.request in readable:
                            data = self.request.recv(32768)
                            if not data:
                                break
                            channel.sendall(data)
                        if channel in readable:
                            data = channel.recv(32768)
                            if not data:
                                break
                            self.request.sendall(data)
                finally:
                    if channel is not None:
                        channel.close()

        server = _LocalServer(('127.0.0.1', local_port), Handler)
        tunnel_id = uuid.uuid4().hex
        with self.lock:
            self.servers[tunnel_id] = server
        threading.Thread(target=server.serve_forever, daemon=True).start()
        return {'id': tunnel_id, 'localPort': local_port,
                'remoteHost': remote_host, 'remotePort': remote_port}

    def stop(self, tunnel_id):
        with self.lock:
            server = self.servers.pop(tunnel_id, None)
        if server is None:
            raise ValueError('转发规则不存在或已停止')
        server.shutdown()
        server.server_close()

    def close(self):
        with self.lock:
            ids = list(self.servers)
        for tunnel_id in ids:
            self.stop(tunnel_id)
