"""Exercise local SSH forwarding with a fake transport and a local echo server."""
import socket
import socketserver
import sys
import threading
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from ssh_tunnel import TunnelManager


class Echo(socketserver.BaseRequestHandler):
    def handle(self):
        data = self.request.recv(1024)
        self.request.sendall(data)


class FakeTransport:
    def __init__(self, port):
        self.port = port

    def is_active(self):
        return True

    def open_channel(self, kind, destination, origin):
        assert kind == 'direct-tcpip'
        assert destination == ('127.0.0.1', self.port)
        return socket.create_connection(destination, timeout=2)


class TunnelSmoke(unittest.TestCase):
    def test_relay_and_stop(self):
        echo = socketserver.ThreadingTCPServer(('127.0.0.1', 0), Echo)
        threading.Thread(target=echo.serve_forever, daemon=True).start()
        reserve = socket.socket()
        reserve.bind(('127.0.0.1', 0))
        local_port = reserve.getsockname()[1]
        reserve.close()
        manager = TunnelManager(FakeTransport(echo.server_address[1]))
        try:
            rule = manager.start(local_port, '127.0.0.1', echo.server_address[1])
            with socket.create_connection(('127.0.0.1', local_port), timeout=2) as client:
                client.sendall(b'moqi')
                self.assertEqual(client.recv(4), b'moqi')
            manager.stop(rule['id'])
            self.assertFalse(manager.servers)
        finally:
            manager.close()
            echo.shutdown()
            echo.server_close()

    def test_invalid_port(self):
        with self.assertRaises(ValueError):
            TunnelManager(FakeTransport(80)).start(65536, '127.0.0.1', 80)


if __name__ == '__main__':
    unittest.main()
