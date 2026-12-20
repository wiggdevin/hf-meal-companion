"""scripts/backup-hosted.py (OD03): encrypt, upload, retain and fetch, against a fake bucket and age."""
import hashlib, importlib.util, json, os, shutil, subprocess, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
spec = importlib.util.spec_from_file_location("backup_hosted", Path(__file__).resolve().parents[2] / "scripts/backup-hosted.py")
hosted = importlib.util.module_from_spec(spec); spec.loader.exec_module(hosted)
BASE, RECIPIENT = "https://ref.supabase.co/storage/v1", "age1" + "q" * 58
SQL = b"-- synthetic dump\n" + b"x" * 4096 + b"\n-- PostgreSQL database dump complete\n"
FAKE_AGE = ("#!/usr/bin/env python3\nimport sys\na=sys.argv[1:]\nout,data=a[a.index('--output')+1],open(a[-1],'rb').read()\n"
            "if '--encrypt' in a: data=b'FAKEAGE:'+a[a.index('--recipient')+1].encode()+b'\\n'+data\n"
            "else:\n head,data=data.split(b'\\n',1); assert head.startswith(b'FAKEAGE:')\nopen(out,'wb').write(data)\n")
class Bucket:
    def __init__(self): self.objects, self.order = {}, []
    def __call__(self, method, url, headers, body=None, content_type="application/json"):
        path = url.removeprefix(f"{BASE}/object/")
        if method == "POST" and path.startswith("list/"):
            p = (json.loads(body) if isinstance(body, bytes) else body)["prefix"]
            names = {r.split("/", 1)[0]: None if "/" in r else "id" for n in self.objects if n.startswith(p) for r in [n[len(p):]]}
            return json.dumps([{"name": n, "id": i} for n, i in sorted(names.items())]).encode()
        if method == "POST":
            name = path.removeprefix("backups/"); self.objects[name] = body; self.order.append(name); return b"{}"
        if method == "DELETE":
            for name in body["prefixes"]: del self.objects[name]
            return b"[]"
        return self.objects[path.removeprefix("backups/")]
class HostedBackupTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        b = self.root / "bin"; b.mkdir(); (b / "age").write_text(FAKE_AGE); (b / "age").chmod(0o755); self.bucket = Bucket()
        env = {"PATH": f"{b}:/usr/bin:/bin", "SUPABASE_DB_URL": "set", "SUPABASE_ACCESS_TOKEN": "set",
               "BACKUP_AGE_RECIPIENT": RECIPIENT, "RUNNER_TEMP": str(self.root)}
        for ctx in (patch.dict(os.environ, env, clear=True), patch.object(hosted, "http", self.bucket),
                    patch.object(hosted.storage, "credentials", lambda: (BASE, {"apikey": "k"})),
                    patch.object(hosted, "take_sql", self.fake_sql), patch.object(hosted, "take_media", self.fake_media)):
            self.enterContext(ctx)
    def fake_sql(self, work):
        (work / "sql").mkdir(); dump = work / "sql" / "2026-10-17T083000Z-abcdef12.sql"; dump.write_bytes(SQL)
        return dump, {"file": dump.name, "bytes": len(SQL), "sha256": hashlib.sha256(SQL).hexdigest(),
                      "postgres_major": 17, "taken_at": "2026-10-17T083000Z", "host": "pooler", "database": "postgres"}
    def fake_media(self, work):
        d = work / "media" / "run"; (d / "objects").mkdir(parents=True); data = b"\x89PNG synthetic"
        dig = hashlib.sha256(data).hexdigest(); (d / "objects" / dig).write_bytes(data)
        obj = {"name": "u/a.png", "sha256": dig, "bytes": len(data)}
        (d / "manifest.json").write_text(json.dumps({"format": "smc-storage-v1", "objects": [obj]}))
        return d, {"ok": True, "objects": 1, "bytes": len(data), "directory": str(d)}
    def seed(self, days, tag, leaf, payload):
        for d in days: self.bucket.objects[f"hosted/2026-09-{d:02d}T083000Z-{tag * 7}{d % 10}/{leaf}"] = payload
    def fail(self, fn):
        with self.assertRaises(hosted.HostedBackupError): fn()
    def key_file(self, text="k"): p = self.root / "key.txt"; p.write_text(text); return p
    def test_guards_missing_env_bad_recipient_and_size_limit(self):
        with patch.dict(os.environ, {"SUPABASE_DB_URL": ""}): self.assertIsNone(hosted.backup(10 ** 9))
        self.assertEqual(self.bucket.objects, {})
        with patch.dict(os.environ, {"BACKUP_AGE_RECIPIENT": "AGE-SECRET-KEY-1ABC"}): self.fail(lambda: hosted.backup(10 ** 9))
        self.fail(lambda: hosted.backup(10)); self.assertEqual(self.bucket.objects, {})
    def test_uploads_encrypted_round_trips_and_rejects_tamper_unsafe_and_used_dir(self):
        receipt = hosted.backup(10 ** 9); stamp = receipt["stamp"]
        self.assertTrue(hosted.STAMP.fullmatch(stamp)); self.assertEqual(self.bucket.order[-1], f"hosted/{stamp}/receipt.json")
        stored = self.bucket.objects[f"hosted/{stamp}/db.sql.gz.age"]
        self.assertTrue(stored.startswith(b"FAKEAGE:" + RECIPIENT.encode()))
        self.assertNotIn(b"synthetic dump", stored); self.assertNotIn("host", receipt["sql"])
        self.assertEqual([p.name for p in self.root.iterdir()], ["bin"])
        identity = self.key_file("AGE-SECRET-KEY-1SYNTHETIC\n")
        dump, media = hosted.fetch(stamp, identity, self.root / "drill")
        self.assertEqual(dump.read_bytes(), SQL)
        self.assertEqual(json.loads(dump.with_name(dump.name + ".json").read_text())["sha256"], hashlib.sha256(SQL).hexdigest())
        self.assertEqual(hosted.storage.verify(media), {"objects": 1, "bytes": 14})
        self.fail(lambda: hosted.fetch(stamp, identity, self.root / "drill"))
        name = f"hosted/{stamp}/receipt.json"; r = json.loads(self.bucket.objects[name])
        r["sql"]["file"] = "../escape.sql"; self.bucket.objects[name] = json.dumps(r).encode()
        self.fail(lambda: hosted.fetch(stamp, identity, self.root / "other")); self.assertFalse((self.root / "escape.sql").exists())
        self.bucket.objects[f"hosted/{stamp}/db.sql.gz.age"] += b"x"
        self.fail(lambda: hosted.fetch(stamp, identity, self.root / "tamper"))
    def test_retention_keeps_newest_fourteen_and_drops_failed_runs(self):
        self.seed(range(1, 17), "0", "receipt.json", b"{}"); self.bucket.objects["hosted/notes/readme.txt"] = b"keep"
        stamp = hosted.backup(10 ** 9)["stamp"]; folders = sorted({n.split("/")[1] for n in self.bucket.objects})
        self.assertIn(stamp, folders); self.assertIn("notes", folders)
        self.assertEqual(len([f for f in folders if hosted.STAMP.fullmatch(f)]), 14)
        self.assertNotIn("2026-09-01T083000Z-00000001", folders)
        self.bucket.objects.clear(); self.seed(range(1, 14), "0", "receipt.json", b"{}")
        self.seed(range(20, 26), "1", "db.sql.gz.age", b"half")
        stamp = hosted.backup(10 ** 9)["stamp"]; folders = sorted({n.split("/")[1] for n in self.bucket.objects})
        self.assertEqual(len(folders), 14)
        self.assertIn("2026-09-01T083000Z-00000001", folders); self.assertIn(stamp, folders)
@unittest.skipUnless(shutil.which("age") and shutil.which("age-keygen"), "age is not installed")
class RealAgeTest(unittest.TestCase):
    def test_encrypts_to_the_public_key_and_decrypts_only_with_the_identity(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); key = root / "key.txt"
            subprocess.run(["age-keygen", "-o", str(key)], check=True, capture_output=True)
            recipient = subprocess.run(["age-keygen", "-y", str(key)], check=True, capture_output=True, text=True).stdout.strip()
            self.assertTrue(hosted.RECIPIENT.fullmatch(recipient))
            (root / "plain").write_bytes(SQL); hosted.encrypt(hosted.age_binary(), recipient, root / "plain", root / "sealed")
            self.assertFalse((root / "plain").exists()); self.assertNotIn(b"synthetic", (root / "sealed").read_bytes())
            hosted.run([hosted.age_binary(), "--decrypt", "--identity", str(key), "--output", str(root / "open"), str(root / "sealed")])
            self.assertEqual((root / "open").read_bytes(), SQL)
if __name__ == "__main__": unittest.main()
