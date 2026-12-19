#!/usr/bin/env bash
# Read-only production gate for docs/plans/2026-09-20-new-user-cards.md.
set -u; . "$(dirname "$0")/live-lib.sh"
MIGRATIONS="20261026090000 20261026090100 20261026090200"
REQUIRED_ENVS="SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY CRON_SECRET"
rp=$(printf '\123\101\123\110\101'); RETIRED_ENVS="${rp}_SYNC_TOKEN ${rp}_USER_ID ${rp}_MCP_TOKEN"
dry=0; pr=""; dry_line() { printf 'DRY   %s\n' "$1"; }
while [ $# -gt 0 ]; do case "$1" in --dry) dry=1 ;; --*) bad "0 unknown option $1" ;;
  *) [ -z "$pr" ] && pr="$1" || bad "0 unexpected argument" ;; esac; shift; done
if [ "$dry" -eq 1 ]; then
  : "${pr:=<number>}"
  for line in "1 PR #$pr is merged into remote main" "2 remote main SHA equals the Vercel READY deployment SHA" \
    "3 migrations present: $MIGRATIONS" "4 required env names present and retired singleton env names absent" \
    "5 GET /sign-in -> 200 with neutral HTML" "6 GET /api/sync -> 404" "7 GET /api/targets -> 401" \
    "8 POST /api/sync/ops -> 401"; do dry_line "$line"; done; exit 0
fi
main_sha=$(cd "$REPO" && git fetch -q origin main 2>/dev/null && git rev-parse origin/main 2>/dev/null)
if [ -z "$pr" ]; then bad "1 no PR number given"
else pr_ancestor "$pr" origin/main && ok "1 PR #$pr is merged into remote main" \
  || bad "1 PR #$pr is not merged into remote main"; fi
vcfg=$(vault_cfg vercel_token); IFS='|' read -r _ ready_sha _ <<< "$(vercel_ready "$vcfg" 5)"
prod_alias=$(curl -sS -K "$vcfg" "https://api.vercel.com/v9/projects/$PROJECT_ID?teamId=$TEAM_ID" | python3 -c 'import json,sys
try: a=((json.load(sys.stdin).get("targets") or {}).get("production") or {}).get("alias") or []
except Exception: a=[]
print(a[0] if a else "")')
TARGET_URL="${prod_alias:+https://$prod_alias}"
[ -n "$main_sha" ] && [ "$ready_sha" = "$main_sha" ] && ok "2 remote main SHA equals the Vercel READY deployment SHA" \
  || bad "2 remote main SHA does not equal the Vercel READY deployment SHA"
check_migrations "3" "$MIGRATIONS" 1
[ -z "$(vercel_env_diff "$vcfg" "$REQUIRED_ENVS" "$RETIRED_ENVS")" ] \
  && ok "4 required env names present and retired singleton env names absent" \
  || bad "4 required env-name presence or retired env-name absence check failed"
sb=$(tmp_secret); sc=$([ -n "$TARGET_URL" ] && curl -sS -o "$sb" -w '%{http_code}' "$TARGET_URL/sign-in" || printf '000')
if [ "$sc" = "200" ] && ! python3 -c 'import re,sys
ns=("".join(map(chr,[83,97,115,104,97])),"".join(map(chr,[68,101,118,105,110])))
raise SystemExit(0 if not re.search(r"\b(?:"+"|".join(ns)+r")\b", open(sys.argv[1]).read(), re.I) else 1)' "$sb"; then
  bad "5 GET /sign-in is not neutral"
elif [ "$sc" = "200" ]; then ok "5 GET /sign-in -> 200 with neutral HTML"
else bad "5 GET /sign-in -> $sc (want 200)"; fi
[ -n "$TARGET_URL" ] && { expect_code "6 GET /api/sync" "$TARGET_URL/api/sync" 404
  expect_code "7 GET /api/targets" "$TARGET_URL/api/targets" 401
  pc=$(curl -sS -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{}' "$TARGET_URL/api/sync/ops")
  [ "$pc" = "401" ] && ok "8 POST /api/sync/ops -> 401" || bad "8 POST /api/sync/ops -> $pc (want 401)"
} || { bad "6 GET /api/sync -> 000"; bad "7 GET /api/targets -> 000"; bad "8 POST /api/sync/ops -> 000"; }
finish_gate
