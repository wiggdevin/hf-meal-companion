#!/usr/bin/env bash
# R8 — facet cache receipt (read-only). Usage: facet-receipt.sh <supabase-project-ref>
set -u; . "$(dirname "$0")/live-lib.sh"
ref="${1:?project ref}"
cfg=$(auth_cfg "${SUPABASE_ACCESS_TOKEN:-$(zsvault get supabase_access_token | tr -d '\n')}")
sql="select (select count(*) from information_schema.tables where table_schema='public' and table_name='food_facets') table_present,
  (select coalesce(bool_and(c.relrowsecurity and c.relforcerowsecurity),false) from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='public' and c.relname='food_facets') rls_forced,
  (select count(*) from pg_policies where schemaname='public' and tablename='food_facets') policy_count,
  (select coalesce(string_agg(array_to_string(roles,','),';'),'') from pg_policies
   where schemaname='public' and tablename='food_facets') policy_roles,
  (select count(*) from information_schema.role_table_grants where table_schema='public' and table_name='food_facets'
   and grantee='authenticated') authenticated_grants,
  (select count(*) from pg_constraint where conname='food_facets_p_range') p_range_check"
python3 - "$(sb_query "$cfg" "$ref" "$sql")" <<'PY'
import json, sys
try: rows = json.loads(sys.argv[1])
except Exception: print("R8 FAIL: unreadable response"); sys.exit(1)
if not isinstance(rows, list) or not rows: print("R8 FAIL: no row", str(rows)[:200]); sys.exit(1)
r = rows[0]
checks = [("table present", int(r.get("table_present", 0)) == 1), ("RLS enabled and forced", r.get("rls_forced") is True),
  ("exactly one policy", int(r.get("policy_count", 0)) == 1), ("policy role is service_role only", r.get("policy_roles") == "service_role"),
  ("no grant to authenticated", int(r.get("authenticated_grants", 1)) == 0), ("p range CHECK present", int(r.get("p_range_check", 0)) == 1)]
print("R8 facet cache:", "; ".join(f"{n}={'ok' if v else 'FAIL'}" for n, v in checks))
sys.exit(0 if all(v for _, v in checks) else 1)
PY
