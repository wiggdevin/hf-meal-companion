"""Apply missing supabase/migrations/*.sql via Management API (dry run by default).

Usage: python3 scripts/apply-migrations.py [--commit]
Env: SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF (or SUPABASE_URL). Neither is printed.
"""
import json, os, re, sys, urllib.error, urllib.request
from pathlib import Path

MIGRATIONS = Path(__file__).resolve().parent.parent / "supabase" / "migrations"

def project_ref() -> str:
    if ref := os.environ.get("SUPABASE_PROJECT_REF"): return ref
    m = re.match(r"^https://([^.]+)\.supabase\.co", os.environ.get("SUPABASE_URL", ""))
    return m.group(1) if m else sys.exit("set SUPABASE_PROJECT_REF or SUPABASE_URL")

def query(ref: str, token: str, sql: str):
    req = urllib.request.Request(
        f"https://api.supabase.com/v1/projects/{ref}/database/query", data=json.dumps({"query": sql}).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req) as resp: return json.loads(resp.read().decode() or "[]")
    except urllib.error.HTTPError as exc:
        sys.exit(f"Management API returned {exc.code}: {exc.read().decode()[:200]}")

def main() -> None:
    commit = "--commit" in sys.argv
    token = os.environ.get("SUPABASE_ACCESS_TOKEN") or sys.exit("set SUPABASE_ACCESS_TOKEN")
    ref = project_ref()
    repo = sorted((m.group(1), p) for p in MIGRATIONS.glob("*.sql") if (m := re.match(r"^(\d{14})_.+\.sql$", p.name)))
    applied = {r["version"] for r in query(ref, token, "select version from supabase_migrations.schema_migrations;")}
    if not (missing := [(v, p) for v, p in repo if v not in applied]):
        return print(f"nothing to apply: {len(repo)} migrations, all recorded")
    for _, path in missing: print(f"  {'applying' if commit else 'would apply'} {path.name}")
    if not commit: return print("\nDRY RUN — nothing applied. Re-run with --commit.")
    for version, path in missing:
        name, sql = path.name[len(version) + 1:-4], path.read_text()
        query(ref, token, f"begin;\n{sql}\n;insert into supabase_migrations.schema_migrations(version, name, statements) "
                          f"values ($v${version}$v$, $n${name}$n$, array[$s${sql}$s$]);\ncommit;")
        if not query(ref, token, f"select 1 from supabase_migrations.schema_migrations where version = $v${version}$v$;"):
            sys.exit(f"{path.name} did not record — stopping")
        print(f"  applied and recorded {path.name}")

if __name__ == "__main__": main()
