"""Deterministic CLI tests: all databases/tools are synthetic; no network or real backups."""
import contextlib, fcntl, importlib.util, io, json, os, stat, tempfile, unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("database_backup",
                                              Path(__file__).resolve().parents[2] / "scripts/lib/database_backup.py")
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)
FAKE = ("#!/usr/bin/python3\nimport sys, json, os\nfrom pathlib import Path\na=sys.argv[1:]\n"
        "Path({trace!r}).open('a').write(json.dumps({{'tool':{name!r},'args':a,'env':dict(os.environ)}})+'\\n')\n"
        "if '--version' in a: print({name!r}+' (PostgreSQL) {tm}.1')\nelif '--command' in a: print('{sm}0001')\n"
        "elif {name!r}=='pg_dump':\n print('-- synthetic database\\n'+'-- x'*1000)\n"
        " if {footer!r}: print('-- PostgreSQL database dump complete')\n if {fail!r}: sys.exit(2)\n")

class ScriptsTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.bin, self.dest, self.trace = self.root / "bin", self.root / "backups", self.root / "trace.jsonl"
        self.bin.mkdir()
        self.env_patch = patch.dict(os.environ, {"PATH": "/usr/bin:/bin", "HOME": str(self.root), "PG_BIN": str(self.bin),
            "SUPABASE_DB_URL": "postgresql://postgres:secret-synthetic@127.0.0.1:55432/postgres"}, clear=True)
        self.env_patch.start()
        self.previous_umask = os.umask(0o077)
        self.tools()
    def tearDown(self):
        os.umask(self.previous_umask)
        self.env_patch.stop()
        self.temp.cleanup()
    def tools(self, tm=17, sm=17, fail=False, footer=True):
        for n in ("psql", "pg_dump"):
            t = self.bin / n
            t.write_text(FAKE.format(trace=str(self.trace), name=n, tm=tm, sm=sm, footer=footer, fail=fail))
            t.chmod(0o700)
    def run_backup(self, keep=14):
        with contextlib.redirect_stdout(io.StringIO()): backup.backup(backup.connection_env(), self.dest, keep)
        return sorted(self.dest.glob("*.sql"))
    def sqls(self): return list(self.dest.glob("*.sql"))
    def trace_dump(self):
        calls = [json.loads(line) for line in self.trace.read_text().splitlines()]
        return calls, next(r for r in calls if r["tool"] == "pg_dump" and "--format=plain" in r["args"])
    def test_credentials_and_whole_database_dump(self):
        self.run_backup()
        calls, dump = self.trace_dump()
        for f in ("--no-privileges", "--no-acl", "--no-owner"): self.assertNotIn(f, dump["args"])
        narrow = ("-t", "--table", "-T", "--exclude-table", "-n", "--schema", "-N", "--exclude-schema",
                  "--exclude-table-data", "-a", "--data-only", "-s", "--schema-only")
        for arg in dump["args"]:  # no filter so restore-to-branch.sh carries every migrated table (audit F10)
            self.assertFalse(any(arg == f or arg.startswith(f + "=") for f in narrow), arg)
        for r in calls:
            self.assertNotIn("secret-synthetic", " ".join(r["args"]))
            self.assertNotIn("SUPABASE_DB_URL", r["env"])
            self.assertEqual(r["env"]["PGPASSWORD"], "secret-synthetic")
    def test_unique_atomic_private_dumps_with_integrity_receipts(self):
        self.run_backup()
        dumps = self.run_backup()
        self.assertEqual(len(dumps), 2)
        for d in dumps:
            rp = d.with_name(d.name + ".json")
            r = json.loads(rp.read_text())
            self.assertEqual((r["sha256"], r["bytes"]), (backup.digest(d), d.stat().st_size))
            self.assertEqual((stat.S_IMODE(d.stat().st_mode), stat.S_IMODE(rp.stat().st_mode)), (0o600, 0o600))
        self.assertEqual(list(self.dest.glob(".pending-*")), [])
    def test_failure_keeps_previous_backup_and_does_not_rotate(self):
        first = self.run_backup()[0]
        orig = first.read_bytes()
        self.tools(fail=True)
        with self.assertRaises(backup.BackupError): self.run_backup(keep=1)
        self.assertEqual((self.sqls(), first.read_bytes(), list(self.dest.glob(".pending-*"))), ([first], orig, []))
    def test_missing_footer_and_lock_prevent_publication(self):
        self.tools(footer=False)
        with self.assertRaisesRegex(backup.BackupError, "completion footer"): self.run_backup()
        self.assertEqual(self.sqls(), [])
        self.trace.unlink()
        self.dest.mkdir(exist_ok=True)
        with (self.dest / ".backup.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaisesRegex(backup.BackupError, "Another backup"): self.run_backup()
        self.assertFalse(self.trace.exists())
    def test_retention_only_removes_recognized_dumps_after_success(self):
        self.dest.mkdir()
        for n in ("2020-01-01.sql", "2020-01-02.sql", "notes.sql"): (self.dest / n).write_text("old")
        self.run_backup(keep=2)
        self.assertEqual([(self.dest / n).exists() for n in ("2020-01-01.sql", "2020-01-02.sql", "notes.sql")], [False, True, True])
    def test_keep_one_always_retains_new_dump_when_names_share_a_second(self):
        stamp = backup.dt.datetime.now(backup.dt.timezone.utc).strftime("%Y-%m-%dT%H%M%SZ")
        self.dest.mkdir()
        old = self.dest / (stamp + "-ffffffff.sql")
        old.write_text("old")
        os.utime(old, (9999999999, 9999999999))  # future mtime & later suffix cannot displace new dump
        with patch.object(backup.uuid, "uuid4", return_value=type("ID", (), {"hex": "00000000" + "a" * 24})()):
            dumps = self.run_backup(keep=1)
        self.assertTrue(len(dumps) == 1 and dumps[0].name.endswith("-00000000.sql") and not old.exists())
    def test_runtime_or_server_major_mismatch_fails_before_dump(self):
        for tm, sm in ((16, 17), (17, 16)):
            with self.subTest(tool=tm, server=sm):
                self.tools(tm=tm, sm=sm)
                with self.assertRaisesRegex(backup.BackupError, "17"): self.run_backup()
                self.assertEqual(self.sqls(), [])
    def test_connection_settings_cannot_redirect_guard(self):
        for k, v in (("PGHOSTADDR", "unrelated"), ("PGSERVICE", "production"), ("PGOPTIONS", "-c dangerous")): os.environ[k] = v
        env = backup.connection_env()
        for k in ("PGHOSTADDR", "PGSERVICE", "PGOPTIONS"): self.assertNotIn(k, env)
        os.environ["SUPABASE_DB_URL"] += "?host=production"
        with self.assertRaises(backup.BackupError): backup.connection_env()
    def test_restore_rejects_local_production_and_unverified_remote(self):
        for host in ("127.0.0.1", f"db.{backup.PRODUCTION_REF}.supabase.co", "other-production.test"):
            with self.subTest(host=host), self.assertRaises(backup.BackupError):
                backup.restore_identity({"PGHOST": host, "PGDATABASE": "postgres", "PGUSER": "postgres"})
        self.assertFalse(self.trace.exists())
    def test_branch_identity_requires_non_default_child_from_management_api(self):
        ref = "b" * 20
        env = {"PGHOST": "aws-0-us-west-1.pooler.supabase.com", "PGDATABASE": "postgres", "PGUSER": f"postgres.{ref}"}
        os.environ["SUPABASE_ACCESS_TOKEN"] = "synthetic-management-token"
        for is_default in (False, True):
            row = {"project_ref": ref, "parent_project_ref": backup.PRODUCTION_REF, "is_default": is_default}
            op = type("FakeOpener", (), {"open": lambda self, req, timeout: io.BytesIO(json.dumps([row]).encode())})()
            with self.subTest(is_default=is_default), patch.object(backup, "build_opener", return_value=op):
                if is_default:
                    with self.assertRaises(backup.BackupError): backup.restore_identity(env)
                else: self.assertEqual(backup.restore_identity(env), ref)
    def test_restore_checks_integrity_and_uses_transaction(self):
        dump = self.run_backup()[0]
        os.environ["SUPABASE_RESTORE_DB_URL"] = "postgresql://postgres:restore-secret@127.0.0.1:55432/smc_restore_test"
        env = backup.connection_env(True)
        with self.assertRaisesRegex(backup.BackupError, "confirm"): backup.restore(env, dump, "wrong")
        with contextlib.redirect_stdout(io.StringIO()): backup.restore(env, dump, "smc_restore_test")
        last = json.loads(self.trace.read_text().splitlines()[-1])
        self.assertTrue({"--single-transaction", "ON_ERROR_STOP=1"} <= set(last["args"]))
        self.assertNotIn("restore-secret", " ".join(last["args"]))
        dump.write_text("corrupt")
        with self.assertRaisesRegex(backup.BackupError, "integrity"): backup.restore(env, dump, "smc_restore_test")

if __name__ == "__main__":
    unittest.main()
