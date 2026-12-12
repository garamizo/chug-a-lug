"""Exercise backup and staging import with disposable PocketBase data and dummy credentials."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import unittest
import urllib.request
import zipfile

from backup import run_backup


ROOT = Path(__file__).resolve().parents[1]
PB = ROOT / 'pocketbase/pocketbase'
URL = 'http://127.0.0.1:18093'
EMAIL = 'backup@test.invalid'
PASSWORD = 'local-test-password-only'


def api(path, token=None, body=None):
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = token
    req = urllib.request.Request(URL + '/api/' + path, headers=headers,
                                 data=json.dumps(body).encode() if body else None)
    with urllib.request.urlopen(req, timeout=5) as response:
        return json.load(response)


@contextmanager
def disposable(home, staging=False):
    env = dict(PATH=os.environ['PATH'], HOME=str(home), CLOCK='1' if staging else '0',
               PB_ADMIN_EMAIL=EMAIL, PB_ADMIN_PASSWORD=PASSWORD, PB_SKIP_ENV='1',
               PB_HTTP='127.0.0.1:18093', PB_AUTOMIGRATE='false', PB_RATE_LIMITS='off',
               CONDUCTOR_EMAIL='conductor@test.invalid')
    with tempfile.TemporaryFile() as log, subprocess.Popen(
            ['bash', 'scripts/pb-dev.sh', str(home / 'pb_data')], cwd=ROOT,
            env=env, stdout=log, stderr=log) as server:
        try:
            for _ in range(150):
                if server.poll() is not None:
                    log.seek(0)
                    raise RuntimeError(log.read().decode()[-1200:])
                try:
                    api('health')
                    break
                except OSError:
                    time.sleep(0.1)
            else:
                raise RuntimeError('Disposable PocketBase did not start')
            yield api('collections/_superusers/auth-with-password',
                      body=dict(identity=EMAIL, password=PASSWORD))['token']
        finally:
            server.terminate()
            server.wait(timeout=10)


@unittest.skipUnless(PB.is_file(), 'Run just pb-download first')
class BackupRestore(unittest.TestCase):
    def test_restore_clears_copied_signups_once(self):
        links = 'collections/join_links/records'
        signups = 'collections/signups/records'
        expiry = '2099-01-01T00:00:00Z'
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / 'source'
            restored = Path(tmp) / 'restored'
            with disposable(source) as token:
                link = api(links, token, dict(token_hash='synthetic', seats=2, seats_left=2, expires_at=expiry))
                api(signups, token, dict(email='guest@test.invalid', name='Guest', name_key='guest',
                                         expires_at=expiry, link=link['id']))
                snapshot = run_backup(URL, EMAIL, PASSWORD, source)
                manifest = json.loads((snapshot / 'manifest.json').read_text())
                expected = subprocess.check_output([PB, '--version'], text=True).strip().split()[-1]
                self.assertEqual(manifest['pocketbase_version'], expected)
            with zipfile.ZipFile(snapshot / 'pocketbase.zip') as archive:
                archive.extractall(restored / 'pb_data')
            with disposable(restored, staging=True) as token:
                self.assertTrue(api(links + '/' + link['id'], token)['revoked_at'])
                self.assertEqual(api(signups, token)['totalItems'], 0)
                new = api(links, token, dict(token_hash='local', seats=1, seats_left=1, expires_at=expiry))
            with disposable(restored, staging=True) as token:
                self.assertFalse(api(links + '/' + new['id'], token)['revoked_at'])
