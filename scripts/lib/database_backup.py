#!/usr/bin/env python3
"""Private, atomic PostgreSQL dumps and guarded restores. No connection URL enters argv."""
from __future__ import annotations
import argparse, datetime as dt, fcntl, hashlib, json, os, re, subprocess, sys, tempfile, uuid
from pathlib import Path
from urllib.parse import parse_qsl, unquote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

PRODUCTION_REF, REQUIRED_MAJOR = "fivatgdpuenszxxnijpc", 17
DUMP_NAME = re.compile(r"^\d{4}-\d{2}-\d{2}(?:T\d{6}Z-[a-f0-9]{8})?\.sql$")
KEEP_KEYS = {"PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD", "PGPASSFILE",
             "PGSSLMODE", "PGSSLROOTCERT", "PGCONNECT_TIMEOUT", "PATH", "HOME", "LANG", "TMPDIR"}
URL_PARAMS = {"sslmode": "PGSSLMODE", "sslrootcert": "PGSSLROOTCERT", "connect_timeout": "PGCONNECT_TIMEOUT"}

class BackupError(Exception): pass
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl): return None
def fail_if(cond, message):
    if cond: raise BackupError(message)

def connection_env(restore=False):
    env = {k: v for k, v in os.environ.items() if k in KEEP_KEYS}
    key = "SUPABASE_RESTORE_DB_URL" if restore else "SUPABASE_DB_URL"
    if raw := os.environ.get(key):
        try:
            url = urlsplit(raw)
            if url.scheme not in {"postgres", "postgresql"} or not url.hostname or not url.path.strip("/"): raise ValueError()
            env.update(PGHOST=url.hostname, PGPORT=str(url.port or 5432),
                       PGDATABASE=unquote(url.path[1:]), PGUSER=unquote(url.username or "postgres"))
            if url.password is not None: env["PGPASSWORD"] = unquote(url.password)
            for name, value in parse_qsl(url.query, keep_blank_values=True):
                if name not in URL_PARAMS: raise ValueError()
                env[URL_PARAMS[name]] = value
        except (ValueError, TypeError):
            raise BackupError(f"{key} is not a supported PostgreSQL URL; use standard PG* environment settings") from None
    fail_if(not all(env.get(k) for k in ("PGHOST", "PGDATABASE", "PGUSER")),
            f"Set {key}, or PGHOST/PGDATABASE/PGUSER with PGPASSWORD or PGPASSFILE")
    fail_if(not re.fullmatch(r"[A-Za-z0-9_-]+", env["PGDATABASE"]), "PGDATABASE must be a plain database name")
    fail_if("," in env["PGHOST"] or not re.fullmatch(r"[A-Za-z0-9.:-]+", env["PGHOST"]), "A single explicit database host is required")
    if env.get("PGPASSFILE"):
        pf = Path(env["PGPASSFILE"])
        fail_if(not pf.is_file() or pf.stat().st_mode & 0o077, "PGPASSFILE must be a private readable file (mode 0600)")
    env.setdefault("PGCONNECT_TIMEOUT", "15")
    if env["PGHOST"] not in {"127.0.0.1", "::1"}:
        env.setdefault("PGSSLMODE", "require")
        fail_if(env["PGSSLMODE"] not in {"require", "verify-ca", "verify-full"}, "Remote database connections must require TLS")
    return env

def tool(name):
    path = Path(os.environ.get("PG_BIN", "/opt/homebrew/opt/postgresql@17/bin")) / name
    fail_if(not path.is_file() or not os.access(path, os.X_OK),
            f"PostgreSQL {REQUIRED_MAJOR} {name} is unavailable; set PG_BIN to its bin directory")
    return str(path)

def run(args, env, stdout=subprocess.PIPE):
    try: res = subprocess.run(args, env=env, stdout=stdout, stderr=subprocess.PIPE, check=False)
    except OSError: raise BackupError(f"Could not start {Path(args[0]).name}") from None
    fail_if(res.returncode, f"{Path(args[0]).name} failed (exit {res.returncode}); no successful backup/restore recorded")
    return res.stdout.decode().strip() if isinstance(res.stdout, bytes) else ""

def check_versions(env):
    for name in ("pg_dump", "psql"):
        m = re.search(r"PostgreSQL\) (\d+)", run([tool(name), "--version"], env))
        fail_if(not m or int(m[1]) != REQUIRED_MAJOR, f"{name} must be PostgreSQL {REQUIRED_MAJOR}")
    ver = run([tool("psql"), "-X", "--no-password", "--tuples-only", "--no-align",
               "--set", "ON_ERROR_STOP=1", "--command", "SHOW server_version_num"], env)
    fail_if(not ver.isdigit() or int(ver) // 10000 != REQUIRED_MAJOR, f"Database and tools must both use PostgreSQL {REQUIRED_MAJOR}")

def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as src:
        for chunk in iter(lambda: src.read(1024 * 1024), b""): h.update(chunk)
    return h.hexdigest()

def sync_directory(path):
    fd = os.open(path, os.O_RDONLY)
    try: os.fsync(fd)
    finally: os.close(fd)

def backup(env, destination, keep):
    fail_if(keep < 1, "Retention must keep at least one dump")
    destination.mkdir(parents=True, exist_ok=True, mode=0o700); destination.chmod(0o700)
    with (destination / ".backup.lock").open("a") as lock:
        try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError: raise BackupError("Another backup is running; existing dumps were left untouched") from None
        check_versions(env)
        stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H%M%SZ")
        name = f"{stamp}-{uuid.uuid4().hex[:8]}.sql"
        final = destination / name
        with tempfile.TemporaryDirectory(prefix=".pending-", dir=destination) as pending:
            dump, manifest = Path(pending) / name, Path(pending) / f"{name}.json"
            with dump.open("wb") as stream:
                run([tool("pg_dump"), "--no-password", "--format=plain", "--clean", "--if-exists"], env, stream)
                stream.flush(); os.fsync(stream.fileno())
            size = dump.stat().st_size
            fail_if(size < 1024, "Dump is unexpectedly small; existing dumps were left untouched")
            with dump.open("rb") as stream:
                stream.seek(max(0, size - 4096))
                fail_if(b"PostgreSQL database dump complete" not in stream.read(),
                        "Dump has no completion footer; existing dumps were left untouched")
            receipt = {"format": "postgresql-plain-v1", "file": name, "bytes": size, "sha256": digest(dump),
                       "postgres_major": REQUIRED_MAJOR, "taken_at": stamp, "host": env["PGHOST"], "database": env["PGDATABASE"]}
            with manifest.open("w") as stream:
                stream.write(json.dumps(receipt, indent=2) + "\n"); stream.flush(); os.fsync(stream.fileno())
            os.replace(manifest, destination / manifest.name); os.replace(dump, final)
        sync_directory(destination)
        others = sorted((p for p in destination.iterdir() if p != final and p.is_file() and DUMP_NAME.fullmatch(p.name)),
                        key=lambda p: (p.stat().st_mtime_ns, p.name), reverse=True)
        for old in others[keep - 1:]: old.unlink(); old.with_name(old.name + ".json").unlink(missing_ok=True)
        sync_directory(destination)
        print(f"wrote {final} ({size} bytes; sha256 {receipt['sha256']}); keeping {keep}")

def restore_identity(env):
    host, database, user = env["PGHOST"], env["PGDATABASE"], env["PGUSER"]
    if host in {"127.0.0.1", "::1"}:
        fail_if(not re.fullmatch(r"smc_restore_[a-z0-9_]+", database),
                "Local restore requires a disposable database named smc_restore_<name>")
        return database
    direct = re.fullmatch(r"db\.([a-z]{20})\.supabase\.co", host)
    pooler = re.fullmatch(r"aws-\d+-[a-z0-9-]+\.pooler\.supabase\.com", host)
    ref = direct[1] if direct else user.removeprefix("postgres.") if pooler and user.startswith("postgres.") else None
    fail_if(not ref or not re.fullmatch(r"[a-z]{20}", ref) or ref == PRODUCTION_REF,
            "Remote restore requires a verified non-production Supabase branch")
    fail_if(env.get("PGPORT", "5432") != "5432", "Use the branch direct connection or session pooler on port 5432")
    token = os.environ.get("SUPABASE_ACCESS_TOKEN")
    fail_if(not token, "SUPABASE_ACCESS_TOKEN is required to verify the branch before restore")
    req = Request(f"https://api.supabase.com/v1/projects/{PRODUCTION_REF}/branches", headers={"Authorization": f"Bearer {token}"})
    try:
        with build_opener(NoRedirect()).open(req, timeout=20) as resp: branches = json.load(resp)
    except Exception:
        raise BackupError("Could not verify the restore target against Supabase branch metadata") from None
    valid = isinstance(branches, list) and any(
        isinstance(b, dict) and b.get("project_ref") == ref
        and b.get("parent_project_ref") == PRODUCTION_REF and b.get("is_default") is False for b in branches)
    fail_if(not valid, "Restore target is not a non-default branch of the app's production project")
    return ref

def restore(env, dump, confirm):
    target = restore_identity(env)
    fail_if(confirm != target, "--confirm must exactly name the verified branch ref or disposable local database")
    try: receipt = json.loads(dump.with_name(dump.name + ".json").read_text())
    except (OSError, ValueError): raise BackupError("Restore requires the matching JSON integrity receipt from backup.sh") from None
    bad = (not isinstance(receipt, dict) or receipt.get("file") != dump.name
           or receipt.get("sha256") != digest(dump) or receipt.get("bytes") != dump.stat().st_size)
    fail_if(bad, "Backup integrity check failed; nothing restored")
    check_versions(env)
    run([tool("psql"), "-X", "--no-password", "--single-transaction", "--set", "ON_ERROR_STOP=1", "--file", str(dump)], env)
    print(f"restored verified dump into {target}")

def main():
    os.umask(0o077)
    if any("postgres://" in a or "postgresql://" in a for a in sys.argv[1:]):
        print("Connection URLs belong in environment variables, never command arguments", file=sys.stderr)
        return 1
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    save = modes.add_parser("backup")
    save.add_argument("--destination", type=Path,
                      default=Path(os.environ.get("SMC_BACKUP_DIR", str(Path.home() / "Backups/supabase/meal-companion"))))
    save.add_argument("--keep", type=int, default=14)
    load = modes.add_parser("restore")
    load.add_argument("dump", type=Path); load.add_argument("--confirm", required=True)
    args = parser.parse_args()
    try:
        env = connection_env(args.mode == "restore")
        backup(env, args.destination, args.keep) if args.mode == "backup" else restore(env, args.dump, args.confirm)
    except (BackupError, OSError) as error:
        print(f"backup: {error}", file=sys.stderr); return 1
    return 0

if __name__ == "__main__": sys.exit(main())
