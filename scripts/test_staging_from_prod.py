import io
import os
import shutil
import tempfile
import unittest
from unittest import mock
import zipfile
from pathlib import Path

import staging_from_prod as sfp


def tree(root):
    """Every file under root with its bytes, to compare directories exactly."""
    root = Path(root)
    return {str(p.relative_to(root)): (p.read_bytes() if p.is_file() else None) for p in sorted(root.rglob("*"))}


def write(path, text):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        self.staging = self.tmp / "staging"
        for d in ("pb_data", "gtfs", "places", "recordings"):
            write(self.staging / d / "old.txt", f"old {d}")
        write(self.staging / "pb_data" / "data.db", "old db")
        self.snap = self.make_snapshot(self.tmp / "snap")
        self.calls = []

    def make_snapshot(self, snap, zip_bytes=None):
        snap.mkdir()
        if zip_bytes is None:
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w") as z:
                z.writestr("data.db", "new db")
                z.writestr("storage/x", "x")
            zip_bytes = buf.getvalue()
        (snap / "pocketbase.zip").write_bytes(zip_bytes)
        write(snap / "gtfs" / "new.txt", "new gtfs")
        write(snap / "places" / "new.txt", "new places")
        return snap

    def compose(self, args):
        self.calls.append(args[0])

    def replace(self, healthy):
        sfp.replace_staging(self.snap, self.staging, self.compose, healthy)


class CheckPaths(Base):
    def test_refuses_equal_nested_and_checkout(self):
        prod = self.tmp / "prod"
        checkout = self.tmp / "repo"
        for prod_home, staging_home in ((prod, prod), (prod, prod / "s"), (prod / "p", prod)):
            with self.assertRaises(RuntimeError):
                sfp.check_paths(prod_home, staging_home, [checkout])
        with self.assertRaises(RuntimeError):
            sfp.check_paths(prod, checkout / "stg", [checkout])
        with self.assertRaises(RuntimeError):
            sfp.check_paths(checkout / "prod", self.staging, [checkout])
        sfp.check_paths(prod, self.staging, [checkout])


class Replace(Base):
    def test_not_found_is_not_healthy(self):
        error = sfp.urllib.error.HTTPError('test', 404, 'missing', {}, None)
        with mock.patch.object(sfp.urllib.request, 'urlopen', side_effect=error):
            self.assertFalse(sfp._poll(0)())

    def test_keep_local_budget_across_refreshes(self):
        write(self.snap / 'places/budget.json', 'production')
        write(self.staging / 'places/budget.json', 'local')
        for _ in range(2):
            self.replace(lambda: True)
            self.assertEqual((self.staging / 'places/budget.json').read_text(), 'local')

    def test_rollback_keeps_calls_the_failed_run_made(self):
        write(self.staging / 'places/budget.json', 'local')
        checks = []
        def health():
            # The new stack answered one paid lookup before failing its health check.
            if not checks:
                write(self.staging / 'places/budget.json', 'local plus one')
            checks.append(1)
            return len(checks) > 1
        with self.assertRaises(RuntimeError):
            self.replace(health)
        self.assertEqual((self.staging / 'places/budget.json').read_text(), 'local plus one')

    def test_first_rollback_keeps_calls_the_failed_run_made(self):
        shutil.rmtree(self.staging / 'places', ignore_errors=True)
        checks = []
        def health():
            if not checks:
                write(self.staging / 'places/budget.json', 'one call')
            checks.append(1)
            return len(checks) > 1
        with self.assertRaises(RuntimeError):
            self.replace(health)
        self.assertEqual((self.staging / 'places/budget.json').read_text(), 'one call')

    def test_rollback_stops_before_moving_data_and_rechecks(self):
        snapshots = []
        def compose(args):
            snapshots.append((args[0], (self.staging / 'pb_data/data.db').read_text()))
        health = mock.Mock(side_effect=[False, True])
        with self.assertRaises(RuntimeError):
            sfp.replace_staging(self.snap, self.staging, compose, health)
        self.assertEqual(snapshots, [('stop','old db'), ('up','new db'), ('stop','new db'), ('up','old db')])
        self.assertEqual(health.call_count, 2)

    def test_corrupt_zip_changes_nothing(self):
        bad = self.make_snapshot(self.tmp / "bad", zip_bytes=b"not a zip")
        before = tree(self.staging)
        with self.assertRaises(Exception):
            sfp.replace_staging(bad, self.staging, self.compose, lambda: True)
        self.assertEqual(self.calls, [])
        self.assertEqual(tree(self.staging), before)

    def test_zip_without_data_db_changes_nothing(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("other", "x")
        bad = self.make_snapshot(self.tmp / "bad", zip_bytes=buf.getvalue())
        before = tree(self.staging)
        with self.assertRaises(RuntimeError):
            sfp.replace_staging(bad, self.staging, self.compose, lambda: True)
        self.assertEqual((self.calls, tree(self.staging)), ([], before))

    def test_success(self):
        recordings = tree(self.staging / "recordings")
        self.replace(lambda: True)
        self.assertEqual((self.staging / "pb_data" / "data.db").read_text(), "new db")
        self.assertFalse((self.staging / "pb_data" / "old.txt").exists())
        self.assertEqual((self.staging / "gtfs" / "new.txt").read_text(), "new gtfs")
        self.assertEqual((self.staging / "places" / "new.txt").read_text(), "new places")
        self.assertEqual(tree(self.staging / "recordings"), recordings)
        self.assertEqual(self.calls, ["stop", "up"])
        self.assertEqual([p.name for p in self.staging.iterdir() if p.name.endswith((".previous", ".new"))], [])

    def test_failed_stop_preserves_both_data_sets(self):
        def stop_fails(args):
            self.compose(args)
            if self.calls == ['stop', 'up', 'stop']:
                raise RuntimeError('could not stop')
        with self.assertRaisesRegex(RuntimeError, 'could not stop'):
            sfp.replace_staging(self.snap, self.staging, stop_fails, lambda: False)
        self.assertEqual((self.staging / 'pb_data/data.db').read_text(), 'new db')
        self.assertEqual((self.staging / 'pb_data.previous/data.db').read_text(), 'old db')

    def test_unhealthy_rolls_back(self):
        before = tree(self.staging)
        with self.assertRaises(RuntimeError):
            self.replace(lambda: False)
        self.assertEqual(self.calls, ["stop", "up", "stop", "up"])
        self.assertEqual(tree(self.staging), before)


class Failures(Base):
    def test_rename_failing_mid_swap_rolls_back(self):
        before = tree(self.staging)
        real = Path.rename

        def flaky(path, target):
            if path.name == "gtfs.new":  # pb_data swapped, gtfs.previous made, then this fails
                raise OSError("disk says no")
            return real(path, target)
        Path.rename = flaky
        self.addCleanup(setattr, Path, "rename", real)
        with self.assertRaises(RuntimeError):
            self.replace(lambda: True)
        Path.rename = real
        self.assertEqual(tree(self.staging), before)

    def test_compose_up_failing_after_swap_rolls_back(self):
        before = tree(self.staging)

        def compose(args):
            self.calls.append(args[0])
            if args[0] == "up" and self.calls.count("up") == 1:
                raise OSError("docker failed")
        with self.assertRaises(RuntimeError):
            sfp.replace_staging(self.snap, self.staging, compose, lambda: True)
        self.assertEqual(self.calls, ["stop", "up", "stop", "up"])
        self.assertEqual(tree(self.staging), before)


class FromProd(Base):
    def run_all(self, backup_prod, healthy, staging_home=None):
        self.staged = []
        sfp.from_prod(self.tmp / "prod", staging_home or self.staging, [self.tmp / "repo"],
                      lambda: self.staged.append(1) or self.tmp / "stg-snap", backup_prod,
                      self.compose, healthy)

    def test_prod_backup_failure_changes_nothing(self):
        def boom():
            raise RuntimeError("prod down")
        before = tree(self.staging)
        with self.assertRaises(RuntimeError):
            self.run_all(boom, lambda: True)
        self.assertEqual((self.calls, tree(self.staging)), ([], before))

    def test_staging_down_is_started_and_backed_up_first(self):
        states = iter([False, True, True])  # down, then up after start, then healthy after the swap
        self.run_all(lambda: self.snap, lambda: next(states))
        self.assertEqual(self.calls, ["up", "stop", "up"])
        self.assertEqual(self.staged, [1])
        self.assertEqual((self.staging / "pb_data" / "data.db").read_text(), "new db")

    def test_staging_will_not_start_changes_nothing(self):
        before = tree(self.staging)
        with self.assertRaises(RuntimeError):
            self.run_all(lambda: self.snap, lambda: False)
        self.assertEqual((self.staged, tree(self.staging)), ([], before))

    def test_never_run_staging_skips_its_backup(self):
        fresh = self.tmp / "fresh"
        fresh.mkdir()
        self.run_all(lambda: self.snap, lambda: True, staging_home=fresh)
        self.assertEqual(self.staged, [])
        self.assertEqual((fresh / "pb_data" / "data.db").read_text(), "new db")
        self.assertFalse((fresh / "pb_data.previous").exists())


if __name__ == "__main__":
    unittest.main()


class Credentials(unittest.TestCase):
    GOOD = {"PB_ADMIN_EMAIL": "a@x", "PB_ADMIN_PASSWORD": "prod-pw", "INTERNAL_SECRET": "prod-secret",
            "STAGING_PB_ADMIN_PASSWORD": "staging-pw", "STAGING_INTERNAL_SECRET": "staging-secret"}

    def refused(self, **changes):
        env = {k: v for k, v in {**self.GOOD, **changes}.items() if v is not None}
        with mock.patch.dict(os.environ, env, clear=True), mock.patch.object(sfp, "from_prod") as from_prod, \
                mock.patch.object(sfp, "run_backup") as backup, mock.patch.object(sfp.subprocess, "run") as run:
            with self.assertRaises(RuntimeError) as caught:
                sfp.main()
        for touched in (from_prod, backup, run):
            touched.assert_not_called()
        return str(caught.exception)

    def test_missing_or_shared_staging_credentials_refuse_before_anything(self):
        self.assertIn("STAGING_INTERNAL_SECRET", self.refused(STAGING_INTERNAL_SECRET=None))
        self.assertIn("STAGING_INTERNAL_SECRET", self.refused(STAGING_INTERNAL_SECRET=""))
        self.assertIn("STAGING_PB_ADMIN_PASSWORD", self.refused(STAGING_PB_ADMIN_PASSWORD=None))
        self.assertIn("must differ", self.refused(STAGING_INTERNAL_SECRET="prod-secret"))
        self.assertIn("must differ", self.refused(STAGING_PB_ADMIN_PASSWORD="prod-pw"))
        self.assertIn("PB_ADMIN_EMAIL", self.refused(PB_ADMIN_EMAIL=None))

    def test_own_credentials_pass(self):
        sfp.check_credentials(self.GOOD)
