"""Smoke-test SFTP requests without a live device or credentials."""
import io
import json
import stat
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from ssh_agent import SSHAgent


class FakeSFTP:
    def normalize(self, path):
        return '/home/test' if path == '.' else path

    def listdir_attr(self, _path):
        return [
            SimpleNamespace(filename='notes.txt', st_mode=stat.S_IFREG, st_size=9, st_mtime=1),
            SimpleNamespace(filename='configs', st_mode=stat.S_IFDIR, st_size=0, st_mtime=2),
        ]

    def put(self, local, remote):
        self.upload = (local, remote)

    def get(self, remote, local):
        self.download = (remote, local)


class SftpSmoke(unittest.TestCase):
    def setUp(self):
        self.agent = SSHAgent()
        self.agent.client = object()
        self.agent.sftp = FakeSFTP()

    def request(self, command):
        output = io.StringIO()
        with redirect_stdout(output):
            self.agent.sftp_request(dict(command, requestId='smoke'))
        return json.loads(output.getvalue())

    def test_list_sort_and_path(self):
        result = self.request({'type': 'sftp-list', 'path': '.'})
        self.assertEqual(result['requestId'], 'smoke')
        self.assertEqual(result['result']['path'], '/home/test')
        self.assertEqual([item['name'] for item in result['result']['entries']], ['configs', 'notes.txt'])

    def test_transfer_paths(self):
        self.request({'type': 'sftp-upload', 'path': '/home/test', 'localPath': 'C:/tmp/notes.txt'})
        self.assertEqual(self.agent.sftp.upload, ('C:/tmp/notes.txt', '/home/test/notes.txt'))
        self.request({'type': 'sftp-download', 'path': '/home/test/notes.txt', 'localPath': 'C:/tmp/out.txt'})
        self.assertEqual(self.agent.sftp.download, ('/home/test/notes.txt', 'C:/tmp/out.txt'))

    def test_error_is_scoped_to_request(self):
        result = self.request({'type': 'unknown'})
        self.assertIn('error', result)
        self.assertEqual(result['requestId'], 'smoke')


if __name__ == '__main__':
    unittest.main()
