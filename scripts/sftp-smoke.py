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
    data = b'old'
    mode = stat.S_IFREG | 0o640

    def lstat(self, path):
        return SimpleNamespace(st_mode=self.mode)

    def open(self, path, mode):
        if mode == 'rb':
            return io.BytesIO(self.data)
        self.temp = path
        self.buffer = io.BytesIO()
        self.buffer.close = lambda: None
        return self.buffer

    def chmod(self, path, mode):
        self.permissions = mode

    def remove(self, path):
        self.temp = None

    def posix_rename(self, source, target):
        self.data = self.buffer.getvalue()
        self.temp = None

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

    def test_edit_and_stale_version(self):
        server = self.agent.sftp
        read = dict(type='sftp-read', path='/a')
        version = self.request(read)['result']['version']
        save = dict(type='sftp-save', path='/a', text='中文\r\n', version=version)
        updated = self.request(save)['result']
        self.assertEqual(updated['version'], self.request(read)['result']['version'])
        self.assertEqual(server.permissions, 0o640)
        self.assertIn('error', self.request(dict(save, text='conflict')))
        self.assertIsNone(server.temp)
        self.assertEqual(server.data, save['text'].encode())

    def test_invalid_files(self):
        server = self.agent.sftp
        for data in (b'a\0', b'\xff', b'a' * 524289):
            server.data = data
            self.assertIn('error', self.request(dict(type='sftp-read', path='/a')))
        server.data = b'ok'
        server.mode = stat.S_IFLNK
        self.assertIn('error', self.request(dict(type='sftp-read', path='/a')))

    def test_error_is_scoped_to_request(self):
        result = self.request({'type': 'unknown'})
        self.assertIn('error', result)
        self.assertEqual(result['requestId'], 'smoke')


if __name__ == '__main__':
    unittest.main()
