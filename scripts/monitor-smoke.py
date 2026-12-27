"""Real SSH transport on loopback, deterministic Linux counters, no external host."""
import sys
import socket
import threading
import unittest
from pathlib import Path
import paramiko

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from ssh_monitor import parse_snapshot, sample, PROBE


def fixture(index):
    return (f"cpu {20 + 25 * index} 0 0 {80 + 75 * index} 0 0 0 0 0 0\n"
            "MemTotal: 8000 kB\nMemAvailable: 3000 kB\ndisk 9000 4000\n"
            f"net {100 + 200 * index} {300 + 100 * index}\n")


class ProbeServer(paramiko.ServerInterface):
    index = 0

    def check_auth_none(self, username):
        return paramiko.AUTH_SUCCESSFUL

    def check_channel_request(self, kind, chanid):
        return paramiko.OPEN_SUCCEEDED

    def check_channel_exec_request(self, channel, command):
        if command != PROBE.encode():
            return False
        channel.sendall(fixture(self.index).encode())
        channel.shutdown_write()
        self.index += 1
        return True


class MonitorTest(unittest.TestCase):
    def test_rates(self):
        first, old = parse_snapshot(fixture(0), 10, None)
        self.assertIsNone(first['cpu'])
        data, _ = parse_snapshot(fixture(1), 12, old)
        self.assertEqual(data, dict(cpu=25, memory=8000, used=5000, disk=9000,
                                    diskUsed=4000, rx=100, tx=50))
        with self.assertRaises(ValueError):
            parse_snapshot('unknown command', 13, old)

    def test_separate_channels(self):
        a, b = socket.socketpair()
        server = paramiko.Transport(a)
        client = paramiko.Transport(b)
        try:
            server.add_server_key(paramiko.RSAKey.generate(2048))
            server.start_server(event=threading.Event(), server=ProbeServer())
            client.start_client(timeout=5)
            client.auth_none('test')
            session = paramiko.SSHClient()
            session.get_transport = lambda: client
            shell = client.open_session(timeout=5)
            first, old = sample(session, None)
            second, _ = sample(session, old)
            self.assertEqual(second['cpu'], 25)
            self.assertFalse(shell.closed)
            self.assertFalse(shell.recv_ready())
        finally:
            client.close()
            server.close()


if __name__ == '__main__':
    unittest.main()
