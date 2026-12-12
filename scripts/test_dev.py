"""Exercise the actual launchers with stand-in executables, without starting servers."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class DevIsolation(unittest.TestCase):
    def test_dev_targets_do_not_inherit_live_values(self):
        with tempfile.TemporaryDirectory() as temp:
            home = Path(temp)
            fake = home / 'probe'
            fake.write_text('#!/usr/bin/env python3\nimport os,json\nprint(json.dumps(dict(os.environ)))\n')
            fake.chmod(0o700)
            env = dict(os.environ, HOME=temp, PB_URL='http://127.0.0.1:8090', PUBLIC_PB_URL='https://pb.chugalug.app',
                       INTERNAL_SECRET='production', PB_ADMIN_PASSWORD='production', CHUG_DATA='/production',
                       PB_HTTP='127.0.0.1:8190', SMTP_PASSWORD='production', CLOUDFLARE_TUNNEL_TOKEN='production',
                       GOOGLE_PLACES_KEY='production', CLOSING_WATCHER='1')
            def read():
                return json.loads(subprocess.check_output(['bash','scripts/dev-env.sh',str(fake)],env=env))
            first, second = read(), read()
            self.assertEqual(first['PB_HTTP'], '127.0.0.1:18089')
            self.assertEqual(first['PB_URL'], 'http://' + first['PB_HTTP'])
            self.assertEqual(first['PUBLIC_PB_URL'], first['PB_URL'])
            self.assertEqual(first['PB_HOST_URL'], first['PB_URL'])
            self.assertEqual(first['CLOSING_WATCHER'], '0')
            self.assertEqual(first['DATA_DIR'], str(home / '.chug-a-lug-dev'))
            self.assertNotIn('production', json.dumps(first))
            for key in ('PB_ADMIN_PASSWORD', 'INTERNAL_SECRET'):
                self.assertGreaterEqual(len(first[key]), 32)
                self.assertEqual(first[key], second[key])
            self.assertNotEqual(first['PB_ADMIN_PASSWORD'], first['INTERNAL_SECRET'])

    def test_local_database_cannot_be_redirected(self):
        with tempfile.TemporaryDirectory() as temp:
            result = subprocess.run(['bash', 'scripts/pb-dev.sh', temp],
                                    env=dict(os.environ, HOME=temp, PB_SKIP_ENV='1', PB_HTTP='127.0.0.1:18089',
                                             PB_ADMIN_EMAIL='', PB_ADMIN_PASSWORD=''), capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('fixed data directory', result.stderr)

    def test_reserved_ports_refused_before_upsert(self):
        for port in (3000, 3100, 8090, 8190):
            with tempfile.TemporaryDirectory() as path:
                result = subprocess.run(['bash', 'scripts/pb-dev.sh', path],
                                        env=dict(os.environ, PB_SKIP_ENV='1', PB_HTTP=f'127.0.0.1:{port}',
                                                 PB_ADMIN_EMAIL='', PB_ADMIN_PASSWORD=''),capture_output=True,text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('test port', result.stderr)

    def test_preview_refuses_live_values(self):
        web = Path(__file__).resolve().parents[1] / 'web'
        env = dict(os.environ, PB_URL='http://127.0.0.1:8090', PUBLIC_PB_URL='https://pb.chugalug.app')
        env.pop('VITEST', None)
        result = subprocess.run(['node', 'node_modules/vite/bin/vite.js', 'preview', '--port', '4173', '--strictPort'],
                                cwd=web, env=env, capture_output=True, text=True, timeout=60)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('isolated local PocketBase', result.stdout + result.stderr)


class ReleaseTests(unittest.TestCase):
    def test_matching_patched_pocketbase_pins(self):
        root = Path(__file__).resolve().parents[1]
        for name in ("scripts/pb-download.sh", "pocketbase/Dockerfile"):
            self.assertIn("PB_VERSION=0.40.6", (root / name).read_text())
