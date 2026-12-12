"""Replace staging's data with a fresh production backup (spec section 6). Production is only read."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zipfile

from backup import run_backup

SWAPPED = ("pb_data", "gtfs", "places")  # recordings/ stays: SIM=0 never reads it
HEALTH_URLS = ("http://127.0.0.1:8190/api/health", "http://127.0.0.1:3100/login")


def _inside(path, parent):
    return path == parent or parent in path.parents


def check_paths(prod_home, staging_home, checkouts):
    prod, staging = Path(prod_home).expanduser().resolve(), Path(staging_home).expanduser().resolve()
    if _inside(prod, staging) or _inside(staging, prod):
        raise RuntimeError("Staging and production data paths must be separate, neither inside the other.")
    for checkout in (Path(c).resolve() for c in checkouts):
        if _inside(prod, checkout) or _inside(staging, checkout):
            raise RuntimeError(f"A data path lies inside the checkout {checkout}; git could delete it.")


def _check_zip(archive):
    with zipfile.ZipFile(archive) as z:
        if z.testzip() is not None or "data.db" not in z.namelist():
            raise RuntimeError("The production snapshot's pocketbase.zip failed validation.")


def replace_staging(prod_snapshot, staging_home, compose, healthy):
    snapshot, home = Path(prod_snapshot), Path(staging_home)
    _check_zip(snapshot / "pocketbase.zip")
    for name in SWAPPED:
        if (home / f"{name}.previous").exists() or (home / f"{name}.new").exists():
            raise RuntimeError(f"{name}.previous or {name}.new is left over from an earlier run; look, then remove it.")
    try:
        with zipfile.ZipFile(snapshot / "pocketbase.zip") as z:
            z.extractall(home / "pb_data.new")
        for name in ("gtfs", "places"):
            if (snapshot / name).is_dir():
                shutil.copytree(snapshot / name, home / f"{name}.new")
            else:
                (home / f"{name}.new").mkdir()
    except BaseException:
        for name in SWAPPED:
            shutil.rmtree(home / f"{name}.new", ignore_errors=True)
        raise
    placed = []  # names whose live directory is the new copy (so, with no .previous, to be removed)

    def roll_back(reason):
        # Keep both versions in place if Compose cannot release the bind mounts.
        compose(["stop"])
        # The failed run may already have spent paid calls: its counter goes back with the old data,
        # or stays on its own when staging had no places/ before (a first refresh).
        counter = home / "places" / "budget.json"
        spent = counter.read_bytes() if "places" in placed and counter.is_file() else None
        for name in SWAPPED:
            previous = home / f"{name}.previous"
            if previous.exists():  # also catches a swap that died between its two renames
                shutil.rmtree(home / name, ignore_errors=True)
                previous.rename(home / name)
            elif name in placed:
                shutil.rmtree(home / name, ignore_errors=True)
            shutil.rmtree(home / f"{name}.new", ignore_errors=True)
        if spent is not None:
            (home / "places").mkdir(exist_ok=True)
            (home / "places" / "budget.json").write_bytes(spent)
        compose(["up", "-d"])
        if not healthy():
            raise RuntimeError(f"{reason}. Restored staging data but services failed health checks.")
        raise RuntimeError(f"{reason}; staging rolled back to its previous data.")

    try:
        compose(["stop"])
        budget = home / "places" / "budget.json"
        copied = home / "places.new" / "budget.json"
        copied.unlink(missing_ok=True)
        if budget.is_file():
            shutil.copy2(budget, copied)
        for name in SWAPPED:
            if (home / name).exists():
                (home / name).rename(home / f"{name}.previous")
            (home / f"{name}.new").rename(home / name)
            placed.append(name)
        compose(["up", "-d"])
        ok = healthy()
    except Exception as error:
        roll_back(f"Replacing staging failed ({error})")
    if not ok:
        roll_back("Staging did not become healthy within 90 seconds")
    for name in SWAPPED:
        shutil.rmtree(home / f"{name}.previous", ignore_errors=True)


def from_prod(prod_home, staging_home, checkouts, backup_staging, backup_prod, compose, healthy):
    check_paths(prod_home, staging_home, checkouts)
    staging_snapshot = None
    if (Path(staging_home) / "pb_data" / "data.db").exists():
        if not healthy():
            compose(["up", "-d"])
            if not healthy():
                raise RuntimeError("Staging has data but will not start; nothing was changed.")
        staging_snapshot = backup_staging()
    else:
        print("Staging has never run: skipping its backup.")
    prod_snapshot = backup_prod()
    replace_staging(prod_snapshot, staging_home, compose, healthy)
    print(f"Staging now holds production's data.\n  production snapshot: {prod_snapshot}\n  staging's previous data: {staging_snapshot or 'none'}")


def _poll(timeout=90):
    """Callable: True once PocketBase and the web server both answer, False after `timeout` seconds."""
    def answers(url):
        try:
            with urllib.request.urlopen(url, timeout=5) as response:
                return response.status == 200
        except OSError:
            return False

    def healthy():
        deadline = time.monotonic() + timeout
        while not all(answers(u) for u in HEALTH_URLS):
            if time.monotonic() >= deadline:
                return False
            time.sleep(2)
        return True
    return healthy


def check_credentials(env):
    """The same refusal as staging-up.sh: staging must not hold anything production accepts."""
    for name in ("PB_ADMIN_EMAIL", "PB_ADMIN_PASSWORD", "STAGING_INTERNAL_SECRET", "STAGING_PB_ADMIN_PASSWORD"):
        if not env.get(name):
            raise RuntimeError(f"Set {name} in .env.")
    for staging, prod in (("STAGING_INTERNAL_SECRET", "INTERNAL_SECRET"), ("STAGING_PB_ADMIN_PASSWORD", "PB_ADMIN_PASSWORD")):
        if env[staging] == env.get(prod, ""):
            raise RuntimeError(f"{staging} must differ from {prod}.")


def main():
    os.umask(0o077)
    check_credentials(os.environ)
    email = os.environ["PB_ADMIN_EMAIL"]
    prod_password, staging_password = os.environ["PB_ADMIN_PASSWORD"], os.environ["STAGING_PB_ADMIN_PASSWORD"]
    prod_home = Path(os.environ.get("CHUG_DATA") or Path.home() / ".chug-a-lug")
    staging_home = Path.home() / ".chug-a-lug-staging"  # never CHUG_DATA
    root = Path(__file__).resolve().parent.parent
    checkouts = [root]
    try:  # the main checkout too, when run from a worktree
        common = subprocess.run(["git", "-C", str(root), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                                capture_output=True, text=True, check=True).stdout.strip()
        checkouts.append(Path(common).parent)
    except (OSError, subprocess.CalledProcessError):
        pass

    def compose(args):
        if args[0] == "up":  # staging-up.sh makes these; this path skips it
            for name in ("pb_data", "gtfs", "places", "recordings", "backups"):  # else Docker makes them as root
                (staging_home / name).mkdir(parents=True, exist_ok=True)
            if subprocess.run(["docker", "network", "inspect", "chugalug-edge"], capture_output=True).returncode:
                subprocess.run(["docker", "network", "create", "chugalug-edge"], capture_output=True, check=True)
        subprocess.run(["docker", "compose", "-p", "chug-a-lug-staging", "-f", str(root / "compose.staging.yml"), *args],
                       check=True)

    from_prod(
        prod_home, staging_home, checkouts,
        lambda: run_backup("http://127.0.0.1:8190", email, staging_password, staging_home, staging_home / "backups"),
        lambda: run_backup(os.environ.get("PB_URL", "http://127.0.0.1:8090"), email, prod_password, prod_home,
                           os.environ.get("BACKUP_DIR")),
        compose, _poll())


if __name__ == "__main__":
    try:
        main()
    except urllib.error.HTTPError as error:
        sys.exit(f"Staging refresh failed: PocketBase returned HTTP {error.code}.")
    except Exception as error:
        sys.exit(f"Staging refresh failed: {error}")
