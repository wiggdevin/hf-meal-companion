#!/usr/bin/env bash
# C6/C10/C14 of docs/plans/2026-09-20-health-polish.md — read-only landing gate.
# Usage: bash scripts/readiness/health-polish-live.sh <PR> --landing 1|2|3 [--migrations "..."] [--env-names "..."]
set -u; . "$(dirname "$0")/live-lib.sh"
PR=""; LANDING=""; MIGRATIONS=""; ENV_NAMES=""
[ $# -gt 0 ] && case "$1" in --*) ;; *) PR="$1"; shift ;; esac
while [ $# -gt 0 ]; do case "$1" in
  --landing) LANDING="${2:-}"; shift 2 ;; --migrations) MIGRATIONS="${2:-}"; shift 2 ;;
  --env-names) ENV_NAMES="${2:-}"; shift 2 ;; *) shift ;; esac; done
case "$LANDING" in
  1) : "${MIGRATIONS:=20261025090100}"; : "${ENV_NAMES:=HEALTH_INGEST_ENABLED HEALTH_TOKEN_KEY HEALTH_TZ}" ;;
  2) : "${MIGRATIONS:=20261025090200 20261025090300}" ;;
  3) : "${MIGRATIONS:=20261024093000 20261024093100 20261024093200 20261024093300}"
     : "${ENV_NAMES:=HEALTH_INGEST_ENABLED HEALTH_TOKEN_KEY HEALTH_TZ}" ;;
  *) bad "0 usage: --landing must be 1, 2, or 3 (got '$LANDING')" ;;
esac
main_sha=$(cd "$REPO" && git fetch -q origin main 2>/dev/null && git rev-parse origin/main 2>/dev/null); merge_sha=""
if [ -z "$PR" ]; then bad "1 no PR number given"
elif [ -z "$main_sha" ]; then bad "1 could not fetch/resolve origin/main"
else
  if pr_ancestor "$PR" origin/main; then ok "1 PR #$PR MERGED, $PR_SHA is an ancestor of origin/main"
  elif [ "$PR_STATE" != "MERGED" ] || [ -z "$PR_SHA" ]; then bad "1 PR #$PR not merged (state='$PR_STATE')"
  else bad "1 PR #$PR MERGED but $PR_SHA is not an ancestor of origin/main"; fi
  merge_sha="$PR_SHA"
fi
vcfg=$(vault_cfg vercel_token); IFS='|' read -r _ ready_sha dep_url <<< "$(vercel_ready "$vcfg" 5)"
[ -n "$ready_sha" ] && { [ "$ready_sha" = "$main_sha" ] || [ "$ready_sha" = "$merge_sha" ]; } \
  && ok "2 latest production deployment READY at ${ready_sha:0:7}, https://$dep_url" \
  || bad "2 latest deployment sha='${ready_sha:-<none>}' (want ${main_sha:-$merge_sha})"
home_body=$(tmp_secret); home_code=$(curl -sS -L -o "$home_body" -w '%{http_code}' "$PROD_URL/")
[ "$home_code" = "200" ] && grep -q '<title>High Frequency</title>' "$home_body" \
  && ok "3 GET $PROD_URL/ -> 200 with <title>High Frequency</title>" || bad "3 GET $PROD_URL/ -> $home_code"
check_migrations "4" "$MIGRATIONS"
if [ -z "$ENV_NAMES" ]; then skip "5 no env names specified for this landing"
else
  diff=$(vercel_env_diff "$vcfg" "$ENV_NAMES")
  for n in $ENV_NAMES; do
    [[ "$diff" =~ (^|[,:])$n([,;]|$) ]] && bad "5 env $n missing on production" || ok "5 env $n present on production (name only)"
  done
fi
not_503() { local c; c=$(http_status "$PROD_URL$1")
  [ -n "$c" ] && [ "$c" != "503" ] && ok "$2 GET $1 -> $c (not 503)" || bad "$2 GET $1 -> ${c:-<none>}"; }
case "$LANDING" in
  1) not_503 "/api/health/ingest" "L1" ;;
  2) c1=$(http_status "$PROD_URL/api/coach")
     case "$c1" in 5*|'') c2=$(http_status "$PROD_URL/coach")
       case "$c2" in 5*|'') bad "L2 GET /api/coach -> ${c1:-<none>}, /coach -> ${c2:-<none>}" ;;
         *) ok "L2 GET /coach -> $c2 (not 5xx)" ;; esac ;; *) ok "L2 GET /api/coach -> $c1 (not 5xx)" ;; esac ;;
  3) not_503 "/api/health/ingest" "L3"; bc=$(http_status "$PROD_URL/body")
     case "$bc" in 2*|3*) ok "L3 GET /body -> $bc" ;; *) bad "L3 GET /body -> $bc (want 200/3xx)" ;; esac ;;
esac
finish_gate
