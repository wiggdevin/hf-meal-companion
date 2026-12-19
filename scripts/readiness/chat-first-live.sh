#!/usr/bin/env bash
# C8 of docs/plans/2026-09-19-chat-first.md — read-only live receipt gate (task A7).
set -u; . "$(dirname "$0")/live-lib.sh"
PR="${1:-}"
main_sha=$(cd "$REPO" && git fetch -q origin main && git rev-parse origin/main)
if [ -z "$PR" ]; then bad "R1 no PR number given"
else
  IFS='|' read -r _ merged_at merge_sha <<< "$(pr_info "$PR")"
  if [ -z "$merged_at" ] || [ -z "$merge_sha" ]; then bad "R1 PR #$PR not merged or not found"
  elif [ "$merge_sha" = "$main_sha" ]; then ok "R1 PR #$PR merged, sha $merge_sha == origin/main"
  else bad "R1 PR #$PR merge sha $merge_sha != origin/main $main_sha"; fi
fi
vcfg=$(vault_cfg vercel_token); IFS='|' read -r ready_state ready_sha _ <<< "$(vercel_ready "$vcfg" 1)"
[ "$ready_state" = "READY" ] && [ -n "$ready_sha" ] && [ "$ready_sha" = "$main_sha" ] \
  && ok "R2 latest production deployment READY at main $main_sha" \
  || bad "R2 latest deployment state='$ready_state' sha='$ready_sha' (want READY at $main_sha)"
IFS='|' read -r sc sl <<< "$(hdr_code_loc "$PROD_URL/scan")"
case "$sc|$sl" in 307\|*/coach\?open=scan|308\|*/coach\?open=scan) ok "R3 GET /scan -> $sc, Location ends /coach?open=scan" ;;
  *) bad "R3 GET /scan -> $sc Location='$sl' (want 307/308 .../coach?open=scan)" ;; esac
IFS='|' read -r cc cl <<< "$(hdr_code_loc "$PROD_URL/coach")"
case "$cc" in
  301|302|307|308) case "$cl" in *[Ss][Ii][Gg][Nn]*|*[Ll][Oo][Gg][Ii][Nn]*) ok "R4 GET /coach -> $cc sign-in redirect" ;;
    *) bad "R4 GET /coach -> $cc Location='$cl' missing sign-in marker" ;; esac ;;
  200) case "$(curl -sS "$PROD_URL/coach")" in *[Ss]ign?[Ii]n*|*[Ll]ogin*) ok "R4 GET /coach -> 200 w/ sign-in marker" ;;
    *) bad "R4 GET /coach -> 200, no sign-in marker" ;; esac ;;
  *) bad "R4 GET /coach unauthenticated -> $cc" ;;
esac
check_coach_401 "R5 POST /api/coach unauthenticated"
env_report=$(vercel_env_diff "$vcfg" \
  "FEATURE_SCAN NEXT_PUBLIC_FEATURE_SCAN CAPTURE_METHODS NEXT_PUBLIC_CAPTURE_METHODS COACH_ENABLED" NEXT_PUBLIC_COACH_ENABLED)
[ -z "$env_report" ] && ok "R6 production env flags ok (names only)" || bad "R6 production env mismatch: $env_report"
check_drift "R7" /tmp/chat-first-drift.txt "$SUPABASE_REF"
bash "$REPO/scripts/readiness/facet-receipt.sh" "$SUPABASE_REF" && ok "R8 facet cache receipt" || bad "R8 facet cache receipt failed"
exit "$fail"
