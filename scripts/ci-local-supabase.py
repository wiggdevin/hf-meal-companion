#!/usr/bin/env python3
"""Start an ephemeral CI database; never connect this helper to a hosted project."""
import json, os, subprocess, sys, tempfile
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
EXCLUDE = "studio,imgproxy,mailpit,realtime,postgres-meta,edge-runtime,logflare,vector,supavisor"
LOCAL_HOSTS = ("127.0.0.1", "localhost", "::1")

def local_environment(status):
    """Validate everything before returning secrets or allowing a database write."""
    if not isinstance(status, dict): raise ValueError("Local Supabase status must be an object")
    values = {}
    for key in ("API_URL", "DB_URL", "ANON_KEY", "SERVICE_ROLE_KEY"):
        val = status.get(key)
        if not isinstance(val, str) or not val or any(c in val for c in "\r\n\0"):
            raise ValueError("Missing or malformed local Supabase status")
        values[key] = val
    api, db = urlsplit(values["API_URL"]), urlsplit(values["DB_URL"])
    if api.scheme != "http" or api.hostname not in LOCAL_HOSTS or api.username or api.password or api.query or api.fragment:
        raise ValueError("API endpoint must be local HTTP")
    if (db.scheme not in ("postgres", "postgresql") or db.hostname not in LOCAL_HOSTS
            or db.query or db.fragment or not db.username or not db.password or db.path != "/postgres" or not db.port):
        raise ValueError("Database endpoint must be local Postgres")
    pg = {"PGHOST": db.hostname, "PGPORT": str(db.port), "PGDATABASE": "postgres",
          "PGUSER": unquote(db.username), "PGPASSWORD": unquote(db.password),
          "PGCONNECT_TIMEOUT": "10", "PGSSLMODE": "disable"}
    exported = {
        "SUPABASE_TEST_URL": values["API_URL"], "SUPABASE_TEST_ANON_KEY": values["ANON_KEY"],
        "SUPABASE_TEST_SERVICE_ROLE_KEY": values["SERVICE_ROLE_KEY"], "SUPABASE_TEST_DB_URL": values["DB_URL"],
        "SUPABASE_URL": values["API_URL"], "SUPABASE_SERVICE_ROLE_KEY": values["SERVICE_ROLE_KEY"],
        "NEXT_PUBLIC_SUPABASE_URL": values["API_URL"], "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY": values["ANON_KEY"],
    }
    return exported, pg

def mask(value):
    print(f"::add-mask::{value.replace('%', '%25').replace(chr(13), '%0D').replace(chr(10), '%0A')}", flush=True)

def _run(cmd, error, **kw):
    res = subprocess.run(cmd, cwd=ROOT, check=False, **kw)
    if res.returncode: raise RuntimeError(error.format(code=res.returncode))
    return res

def start():
    if os.environ.get("GITHUB_ACTIONS") != "true" or not os.environ.get("GITHUB_ENV"):
        raise ValueError("This startup helper requires an ephemeral GitHub Actions runner")
    # Both streams can contain local keys; never echo or upload them.
    with tempfile.TemporaryFile(mode="w+") as log:
        _run(["pnpm", "exec", "supabase", "start", "-x", EXCLUDE],
             "Local Supabase startup failed (exit {code}); CLI output withheld", stdout=log, stderr=log, timeout=600)
    res = _run(["pnpm", "exec", "supabase", "status", "-o", "json"],
               "Could not read local Supabase status", capture_output=True, text=True, timeout=30)
    try: status = json.loads(res.stdout)
    except (ValueError, TypeError): raise ValueError("Local Supabase status was not valid JSON") from None
    exported, pg = local_environment(status)
    for value in set(exported.values()) | {pg["PGPASSWORD"]}: mask(value)
    _run(["psql", "-X", "-v", "ON_ERROR_STOP=1", "-f", str(ROOT / "supabase/seed/test_helpers.sql")],
         "Local test-helper seed failed; database output withheld", env={**os.environ, **pg}, capture_output=True, timeout=60)
    with open(os.environ["GITHUB_ENV"], "a", encoding="utf8") as output:
        output.writelines(f"{name}={value}\n" for name, value in exported.items())
    print("Local Supabase migrations and test helpers are ready; integration cannot silently skip.")

if __name__ == "__main__":
    try:
        if sys.argv[1:] != ["start"]: raise ValueError("Usage: ci-local-supabase.py start")
        start()
    except (ValueError, RuntimeError, OSError, subprocess.TimeoutExpired) as error:
        print(f"Local integration setup failed: {error if isinstance(error, RuntimeError) else type(error).__name__}", file=sys.stderr)
        sys.exit(1)
