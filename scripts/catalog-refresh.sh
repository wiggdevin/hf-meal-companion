#!/usr/bin/env bash
# Quarterly catalog refresh: local sizing dry run + non-production branch import (stops before prod).
set -euo pipefail

LABEL="${1:?usage: catalog-refresh.sh <version-label> [branch-db-url]}"
BRANCH_DB_URL="${2:-${BRANCH_DB_URL:-}}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ -n "$BRANCH_DB_URL" ] || { echo "pass the branch database URL (arg 2 or BRANCH_DB_URL)" >&2; exit 1; }
case "$BRANCH_DB_URL" in
  *@localhost*|*@127.0.0.1*) ;;
  *)
    [ -n "${BRANCH_PROJECT_REF:-}" ] && [[ "$BRANCH_DB_URL" == *"$BRANCH_PROJECT_REF"* ]] \
      || { echo "refusing: set BRANCH_PROJECT_REF to the branch's ref and use that branch's URL" >&2; exit 1; }
    for u in "${SUPABASE_URL:-}" "${NEXT_PUBLIC_SUPABASE_URL:-}"; do
      ref="${u#https://}"; ref="${ref%%.*}"
      if [ -n "$ref" ] && [[ "$BRANCH_DB_URL" == *"$ref"* ]]; then echo "refusing: that URL names the production project" >&2; exit 1; fi
    done ;;
esac

echo "== 1/2 sizing dry run" >&2
"$ROOT/scripts/catalog-dry-run.sh" "$LABEL"
PYTHON="$ROOT/.venv/bin/python"; [ -x "$PYTHON" ] || PYTHON=python3
echo "== 2/2 branch import" >&2
"$PYTHON" "$ROOT/scripts/import-fdc.py" --db-url "$BRANCH_DB_URL" --version-label "$LABEL"
echo "Stopped before production. Check docs/catalog/sizing.md (>=40% headroom), verify branch, then run prod manually." >&2
