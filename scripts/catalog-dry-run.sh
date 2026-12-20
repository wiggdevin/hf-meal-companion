#!/usr/bin/env bash
# Dry-run catalog sizing on throwaway local Postgres 17 (writes docs/catalog/sizing.md).
set -euo pipefail
LABEL="${1:?usage: catalog-dry-run.sh <version-label>}"
case "$LABEL" in *[!A-Za-z0-9._-]*|"") echo "invalid label: $LABEL" >&2; exit 1 ;; esac
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTAINER=smc-catalog-dryrun
URL="postgres://postgres:postgres@127.0.0.1:5433/postgres"
command -v docker >/dev/null || { echo "docker is not on PATH; start Colima first" >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo "docker daemon is not running; run: colima start" >&2; exit 1; }
trap '[ "${KEEP:-0}" = "1" ] || docker rm -f "$CONTAINER" >/dev/null 2>&1 || true' EXIT
docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
docker run -d --name "$CONTAINER" -e POSTGRES_PASSWORD=postgres -p 5433:5432 postgres:17 >/dev/null
echo "waiting for postgres 17" >&2
for _ in $(seq 1 60); do docker exec "$CONTAINER" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
psql "$URL" -v ON_ERROR_STOP=1 -c "do \$\$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end \$\$;"
for m in 20260911000100_catalog_shell 20260912090000_catalog_tables 20260912090050_catalog_activate 20260912090200_catalog_grants; do
  echo "applying ${m}.sql" >&2
  psql "$URL" -v ON_ERROR_STOP=1 -f "$ROOT/supabase/migrations/${m}.sql"
done
if [ -d "$ROOT/.venv" ]; then PYTHON="$ROOT/.venv/bin/python"
elif python3 -c 'import psycopg, requests' >/dev/null 2>&1; then PYTHON=python3
else echo "pip install -r scripts/requirements.txt (or create .venv)" >&2; exit 1; fi
"$PYTHON" "$ROOT/scripts/import-fdc.py" --db-url "$URL" --version-label "$LABEL" --dry-run
mkdir -p "$ROOT/docs/catalog"
{
  printf '# Catalog sizing — dry run %s\n\nLocal Postgres 17. Regenerate: `./scripts/catalog-dry-run.sh %s`.\n\n' "$LABEL" "$LABEL"
  printf 'Supabase Pro disk is 8 GiB; acceptance requires at least 40 %% headroom.\n\n'
  psql "$URL" -v ON_ERROR_STOP=1 -f "$ROOT/scripts/catalog-size-report.sql"
  printf '\n## Per-source report\n\n'
  psql "$URL" -v ON_ERROR_STOP=1 -v label="$LABEL" \
    <<<"select source, version_label, is_active, row_counts from catalog_versions where version_label = :'label' order by source;"
} > "$ROOT/docs/catalog/sizing.md"
echo "wrote docs/catalog/sizing.md" >&2
