#!/usr/bin/env python3
"""Hosted encrypted backup (OD03): pg_dump + media bucket, age-encrypted, in private Storage.

Usage: python3 scripts/backup-hosted.py backup | fetch <stamp> --identity <key> --dest <dir>
"""
from __future__ import annotations
import argparse, datetime as dt, gzip, hashlib, importlib.util, json, os, re, shutil
import subprocess, sys, tarfile, tempfile, urllib.parse, uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FORMAT, BUCKET, PREFIX, KEEP = "smc-hosted-backup-v1", "backups", "hosted", 14
SQL_OBJECT, MEDIA_OBJECT, RECEIPT_OBJECT = "db.sql.gz.age", "media.tar.gz.age", "receipt.json"
DUMP_FILE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{6}Z-[a-f0-9]{8}\.sql$")
STAMP = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{6}Z-[a-f0-9]{8}$")
RECIPIENT = re.compile(r"^age1[02-9ac-hj-np-z]{58}$")
DEFAULT_MAX_OBJECT_BYTES = 50 * 1024 * 1024

class HostedBackupError(Exception): pass

def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

storage = _load("backup_storage", ROOT / "scripts/backup-storage.py")

def sha256(path):
    h = hashlib.sha256()
    with Path(path).open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""): h.update(chunk)
    return h.hexdigest()

def _check_digest(path, expected, message):
    if Path(path).stat().st_size != expected["bytes"] or sha256(path) != expected["sha256"]:
        raise HostedBackupError(message)

def age_binary():
    if not (found := shutil.which("age")): raise HostedBackupError("age is not installed")
    return found

def run(args, env=None):
    res = subprocess.run(args, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if res.returncode:
        raise HostedBackupError(f"{Path(args[1] if args[0] == sys.executable else args[0]).name} failed (exit {res.returncode})")
    return res.stdout.decode()

def http(method, url, headers, body=None, content_type="application/json"):
    return storage.http(method, url, headers, body, content_type, timeout=300)

def object_url(base, name): return f"{base}/object/{BUCKET}/{urllib.parse.quote(name, safe='/')}"
def upload(base, headers, name, path):
    http("POST", object_url(base, name), {**headers, "x-upsert": "false"}, Path(path).read_bytes(), "application/octet-stream")

def list_folder(base, headers, prefix):
    body = {"prefix": prefix, "limit": 1000, "offset": 0, "sortBy": {"column": "name", "order": "asc"}}
    rows = json.loads(http("POST", f"{base}/object/list/{BUCKET}", headers, body))
    if not isinstance(rows, list): raise HostedBackupError("Invalid storage listing")
    return rows

def encrypt(age, recipient, source, target):
    run([age, "--encrypt", "--recipient", recipient, "--output", str(target), str(source)])
    Path(source).unlink()

def gzip_file(source, target):
    with Path(source).open("rb") as r, gzip.open(target, "wb", compresslevel=9) as w: shutil.copyfileobj(r, w, 1 << 20)
    Path(source).unlink()

def take_sql(work):
    dest = work / "sql"
    run([sys.executable, str(ROOT / "scripts/lib/database_backup.py"), "backup", "--destination", str(dest), "--keep", "1"])
    if len(dumps := sorted(dest.glob("*.sql"))) != 1: raise HostedBackupError("Expected exactly one SQL dump")
    receipt = json.loads(dumps[0].with_name(dumps[0].name + ".json").read_text())
    _check_digest(dumps[0], receipt, "SQL dump does not match its receipt")
    return dumps[0], receipt

def take_media(work):
    out = run([sys.executable, str(ROOT / "scripts/backup-storage.py"), "--dest", str(work / "media")])
    res = json.loads(out.strip().splitlines()[-1])
    if not res.get("ok"): raise HostedBackupError("Media backup failed")
    return Path(res["directory"]), res

def retention(base, headers, keep_stamp):
    stamps = sorted((r["name"] for r in list_folder(base, headers, f"{PREFIX}/")
                     if not r.get("id") and STAMP.fullmatch(r.get("name", ""))), reverse=True)
    complete, doomed = 0, []
    for stamp in stamps:
        names = [r["name"] for r in list_folder(base, headers, f"{PREFIX}/{stamp}/") if r.get("id")]
        if stamp == keep_stamp or RECEIPT_OBJECT in names:
            complete += 1
            if stamp != keep_stamp and complete > KEEP: doomed.append((stamp, names))
        elif stamp < keep_stamp: doomed.append((stamp, names))
    for stamp, names in doomed:
        if names: http("DELETE", f"{base}/object/{BUCKET}", headers, {"prefixes": [f"{PREFIX}/{stamp}/{n}" for n in names]})
    return len(doomed)

def missing_backup_settings(env):
    missing = [k for k in ("SUPABASE_DB_URL", "BACKUP_AGE_RECIPIENT") if not env.get(k)]
    tok_ok = env.get("SUPABASE_ACCESS_TOKEN") or env.get("SUPABASE_SERVICE_ROLE_KEY")
    return missing if tok_ok else [*missing, "SUPABASE_ACCESS_TOKEN"]

def backup(max_object_bytes):
    if missing := missing_backup_settings(os.environ):
        return print(f"hosted backup: skipped ({', '.join(missing)} not set)")
    if not RECIPIENT.fullmatch(recipient := os.environ["BACKUP_AGE_RECIPIENT"].strip()):
        raise HostedBackupError("BACKUP_AGE_RECIPIENT is not an age public key (age1…)")
    age, (base, headers) = age_binary(), storage.credentials()
    stamp = f"{dt.datetime.now(dt.timezone.utc):%Y-%m-%dT%H%M%SZ}-{uuid.uuid4().hex[:8]}"
    work = Path(tempfile.mkdtemp(prefix="smc-hosted-", dir=os.environ.get("RUNNER_TEMP")))
    try:
        work.chmod(0o700)
        dump, sql_receipt = take_sql(work)
        media_dir, media = take_media(work)
        gzip_file(dump, work / "db.sql.gz")
        encrypt(age, recipient, work / "db.sql.gz", work / SQL_OBJECT)
        with tarfile.open(work / "media.tar.gz", "w:gz") as arc: arc.add(media_dir, arcname="media")
        shutil.rmtree(media_dir)
        encrypt(age, recipient, work / "media.tar.gz", work / MEDIA_OBJECT)
        encrypted = {}
        for name in (SQL_OBJECT, MEDIA_OBJECT):
            size = (work / name).stat().st_size
            if size > max_object_bytes:
                raise HostedBackupError(f"{name} is {size} bytes, over the {max_object_bytes}-byte upload limit")
            encrypted[name] = {"bytes": size, "sha256": sha256(work / name)}
        receipt = {"format": FORMAT, "stamp": stamp, "taken_at": sql_receipt["taken_at"],
                   "sql": {k: sql_receipt[k] for k in ("file", "bytes", "sha256", "postgres_major")},
                   "media": {"objects": media["objects"], "bytes": media["bytes"]}, "encrypted": encrypted}
        (work / RECEIPT_OBJECT).write_text(json.dumps(receipt, indent=2) + "\n")
        for name in (SQL_OBJECT, MEDIA_OBJECT, RECEIPT_OBJECT):
            upload(base, headers, f"{PREFIX}/{stamp}/{name}", work / name)
        print(json.dumps({"ok": True, "stamp": stamp, "sql_bytes": receipt["sql"]["bytes"],
                          "media_objects": media["objects"], "encrypted": encrypted, "removed": retention(base, headers, stamp)}))
        return receipt
    finally: shutil.rmtree(work, ignore_errors=True)

def safe_extract(archive, destination):
    root = destination.resolve()
    for m in archive.getmembers():
        target = (destination / m.name).resolve()
        if not (m.isfile() or m.isdir()) or (target != root and root not in target.parents):
            raise HostedBackupError("Media archive holds an unexpected entry")
    archive.extractall(destination, filter="data") if hasattr(tarfile, "data_filter") else archive.extractall(destination)

def fetch(stamp, identity, destination):
    if not STAMP.fullmatch(stamp): raise HostedBackupError("Stamp must look like 2026-10-17T083000Z-1a2b3c4d")
    if not Path(identity).is_file(): raise HostedBackupError("--identity must be the age private key file")
    age, (base, headers), dest = age_binary(), storage.credentials(), Path(destination)
    dest.mkdir(parents=True, exist_ok=True, mode=0o700)
    receipt = json.loads(http("GET", object_url(base, f"{PREFIX}/{stamp}/{RECEIPT_OBJECT}"), headers))
    if receipt.get("format") != FORMAT or receipt.get("stamp") != stamp:
        raise HostedBackupError("Unsupported hosted backup receipt")
    if not DUMP_FILE.fullmatch(str((sql := receipt.get("sql", {})).get("file", ""))):
        raise HostedBackupError("Receipt names an unexpected dump file")
    dump, media = dest / sql["file"], dest / f"{stamp}-media"
    for existing in (dump, media):
        if existing.exists(): raise HostedBackupError(f"{existing.name} already exists in --dest; use an empty directory")
    work = Path(tempfile.mkdtemp(prefix=".fetch-", dir=dest))
    try:
        for name in (SQL_OBJECT, MEDIA_OBJECT):
            (enc := work / name).write_bytes(http("GET", object_url(base, f"{PREFIX}/{stamp}/{name}"), headers))
            _check_digest(enc, receipt["encrypted"][name], f"{name} does not match its receipt")
            run([age, "--decrypt", "--identity", str(identity), "--output", str(work / name.removesuffix(".age")), str(enc)])
        with gzip.open(work / "db.sql.gz", "rb") as r, dump.open("wb") as w: shutil.copyfileobj(r, w, 1 << 20)
        try: _check_digest(dump, sql, "Decrypted SQL dump does not match its receipt")
        except HostedBackupError:
            dump.unlink()
            raise
        dump.with_name(dump.name + ".json").write_text(json.dumps(
            {"format": "postgresql-plain-v1", **sql, "taken_at": receipt["taken_at"]}, indent=2) + "\n")
        with tarfile.open(work / "media.tar.gz", "r:gz") as arc: safe_extract(arc, work / "unpacked")
        (work / "unpacked" / "media").rename(media)
        print(json.dumps({"ok": True, "sql": str(dump), "media": str(media), **storage.verify(media)}))
        return dump, media
    finally: shutil.rmtree(work, ignore_errors=True)

def main(argv=None):
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    modes = parser.add_subparsers(dest="mode", required=True)
    modes.add_parser("backup").add_argument(
        "--max-object-bytes", type=int, default=int(os.environ.get("BACKUP_MAX_OBJECT_BYTES", DEFAULT_MAX_OBJECT_BYTES)))
    load = modes.add_parser("fetch")
    load.add_argument("stamp")
    load.add_argument("--identity", required=True, type=Path)
    load.add_argument("--dest", required=True, type=Path)
    args = parser.parse_args(argv)
    try: backup(args.max_object_bytes) if args.mode == "backup" else fetch(args.stamp, args.identity, args.dest)
    except HostedBackupError as err:
        print(f"hosted backup: {err}", file=sys.stderr)
        return 1
    except Exception as err:  # noqa: BLE001 — HTTP/OS errors can carry URLs or headers.
        print(f"hosted backup: failed ({type(err).__name__})", file=sys.stderr)
        return 1
    return 0

if __name__ == "__main__": sys.exit(main())
