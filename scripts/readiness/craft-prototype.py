"""Run the internal prototype on its own local Supabase project. See docs/plans/2026-12-13-craft-spine.md."""
import argparse
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[2]
PROJECT = "hf-craft-spine"
WORK = ROOT / ".work" / "craft"
SUPABASE = ["pnpm", "exec", "supabase", "--workdir", str(WORK)]
CI = runpy.run_path(str(ROOT / "scripts/ci-local-supabase.py"))
ENV = {k: os.environ[k] for k in ("PATH", "HOME", "USER", "TMPDIR", "LANG") if k in os.environ}


def start():
    # Keep the app's schema and auth rules, with independent ports and persistent demo data.
    path = WORK / "supabase"
    path.mkdir(parents=True, exist_ok=True)
    config = (ROOT / "supabase/config.toml").read_text()
    for original, replacement in [
        ('project_id = "meal-companion"', f'project_id = "{PROJECT}"'),
        ("port = 54321", "port = 57321"), ("port = 54322", "port = 57322"),
        ("shadow_port = 54320", "shadow_port = 57320"), (":3105", ":3524"),
    ]:
        if original not in config:
            raise SystemExit(f"Update prototype configuration for {original}")
        config = config.replace(original, replacement)
    config += "\n[local_smtp]\nenabled = true\nport = 57324\n"
    (path / "config.toml").write_text(config)
    shutil.copytree(ROOT / "supabase/migrations", path / "migrations", dirs_exist_ok=True)
    exclude = CI["EXCLUDE"].replace("mailpit,", "")
    # CLI output can contain credentials.
    subprocess.run([*SUPABASE, "start", "-x", exclude], env=ENV, capture_output=True, check=True)


def local_database():
    status = subprocess.run([*SUPABASE, "status", "-o", "json"], env=ENV, capture_output=True, check=True)
    local, pg = CI["local_environment"](json.loads(status.stdout))
    if local["SUPABASE_TEST_URL"] != "http://127.0.0.1:57321" or pg["PGPORT"] != "57322":
        raise SystemExit("Unexpected prototype database")
    for service, internal, port in [("db", "5432", "57322"), ("kong", "8000", "57321")]:
        bindings = subprocess.check_output(
            ["docker", "port", f"supabase_{service}_{PROJECT}", internal], env=ENV, text=True)
        if not any(row in (f"127.0.0.1:{port}", f"0.0.0.0:{port}") for row in bindings.splitlines()):
            raise SystemExit(f"Unexpected {service} port for {PROJECT}")
    return local, pg


def demo_actors(local, pg):
    # Provision only missing fixtures on the already verified Craft stack. No email is sent.
    if local["SUPABASE_TEST_URL"] != "http://127.0.0.1:57321" or pg["PGPORT"] != "57322":
        raise SystemExit("Unexpected demo target")
    subprocess.run(["node", "--input-type=module", "-e", """
        import { createClient } from '@supabase/supabase-js';
        const { auth } = createClient(process.env.SUPABASE_TEST_URL, process.env.SUPABASE_TEST_SERVICE_ROLE_KEY,
          {auth: {persistSession: false, autoRefreshToken: false}});
        const { data, error } = await auth.admin.listUsers({perPage: 1000});
        if (error) process.exit(1);
        for (const role of ['lift', 'viewer', 'outsider', 'history']) {
          const email = 'craft-' + role + '@example.test';
          if (data.users.some(user => user.email === email)) continue;
          const result = await auth.admin.createUser({email, email_confirm: true});
          if (result.error) process.exit(1);
        }
    """], env={**ENV, **local}, capture_output=True, check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["start", "test", "dev"])
    args = parser.parse_args()
    os.chdir(ROOT)
    if not subprocess.check_output(["node", "--version"], env=ENV, text=True).startswith("v22."):
        raise SystemExit("The prototype requires Node 22")
    if any(Path(name).exists() for name in (".env", ".env.local", ".env.development", ".env.development.local",
                                            ".env.test", ".env.test.local")):
        raise SystemExit("Run from the isolated prototype worktree without environment files")
    if args.action == "start":
        start()
    local, pg = local_database()
    if args.action == "start":
        demo_actors(local, pg)
        subprocess.run(["psql", "-X", "-v", "ON_ERROR_STOP=1", "-f", "supabase/seed/test_helpers.sql",
                        "-f", "scripts/readiness/craft-routines.sql",
                        "-f", "scripts/readiness/craft-tracks.sql",
                        "-f", "scripts/readiness/craft-rides.sql",
                        "-f", "scripts/readiness/craft-shares.sql",
                        "-f", "scripts/readiness/craft-demo.sql"],
                       env={**ENV, **pg}, capture_output=True, check=True)
        subprocess.run(["node", "--conditions=react-server", "--import", "tsx", "scripts/readiness/craft-nutrition.ts"],
                       env={**ENV, **local, "CRAFT_PROTOTYPE_DB": "1"}, check=True)
        print("Local prototype stack ready")
    elif args.action == "test":
        os.execvpe("pnpm", ["pnpm", "test:integration", "tests/health/training-store-db.test.ts",
                           "tests/health/training-import-links-db.test.ts", "tests/server/prototype-day-db.test.ts",
                           "tests/server/prototype-routines-db.test.ts", "tests/server/prototype-tracks-db.test.ts",
                           "tests/server/prototype-track-ingest-db.test.ts", "tests/server/prototype-rides-db.test.ts",
                           "tests/server/prototype-share-store-db.test.ts", "tests/tenancy/admin-prototype-shares.test.ts",
                           "tests/server/prototype-nutrition-db.test.ts", "tests/server/nutrition-review-db.test.ts"],
                   {**ENV, **local, "CRAFT_PROTOTYPE_DB": "1"})
    else:
        os.execvpe("node", ["node", "node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1",
                           "--port", "3524"], {**ENV, **local, "NEXT_TELEMETRY_DISABLED": "1",
                                              "DEV_SIGN_IN_EMAIL": "craft-lift@example.test",
                                              "COACH_ENABLED": "1",
                                              "NEXT_PUBLIC_CRAFT_DEMO": "1"})


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        raise SystemExit(f"{error.cmd[0]} failed with exit code {error.returncode}. Check Docker and the local project.") from None
