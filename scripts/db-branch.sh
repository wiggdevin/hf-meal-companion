#!/usr/bin/env bash
# Manage a Supabase preview branch: <create|env|reset|destroy> [branch-name].
set -euo pipefail
PROJECT_REF="fivatgdpuenszxxnijpc"
BRANCH="${2:-p0-database}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
need() { command -v "$1" >/dev/null 2>&1 || { echo "missing dependency: $1" >&2; exit 3; }; }
branch_status() {
  supabase branches list --project-ref "$PROJECT_REF" -o json | jq -r --arg n "$BRANCH" '.[] | select(.name == $n) | .status'
}
print_env() {
  local j; j="$(supabase branches get "$BRANCH" --project-ref "$PROJECT_REF" -o json)"
  # POSTGRES_URL is the IPv4 transaction pooler; NON_POOLING is IPv6-only.
  for pair in URL:SUPABASE_URL ANON_KEY:SUPABASE_ANON_KEY SERVICE_ROLE_KEY:SUPABASE_SERVICE_ROLE_KEY DB_URL:POSTGRES_URL; do
    printf 'export SUPABASE_TEST_%s="%s"\n' "${pair%%:*}" "$(jq -r ".${pair#*:}" <<<"$j")"
  done
}
case "${1:-}" in
  create)
    need supabase; need jq
    if [ -n "$(branch_status)" ]; then echo "branch $BRANCH already exists, reusing it" >&2
    else supabase branches create "$BRANCH" --project-ref "$PROJECT_REF" --region us-west-1 --persistent --yes; fi
    for _ in $(seq 1 60); do [ "$(branch_status)" = "FUNCTIONS_DEPLOYED" ] && break; sleep 10; done
    print_env ;;
  env) need supabase; need jq; print_env ;;
  reset)
    need supabase; need jq; need psql
    url="$(print_env | sed -n 's/^export SUPABASE_TEST_DB_URL="\(.*\)"$/\1/p')"
    supabase db reset --db-url "$url" --workdir "$ROOT" --yes
    psql "$url" -v ON_ERROR_STOP=1 -f "$ROOT/supabase/seed/test_helpers.sql"
    echo "branch $BRANCH reset: migrations + test helpers applied" ;;
  destroy) need supabase; supabase branches delete "$BRANCH" --project-ref "$PROJECT_REF" --yes ;;
  *) echo "usage: scripts/db-branch.sh <create|env|reset|destroy> [branch-name]" >&2; exit 2 ;;
esac
