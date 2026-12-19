#!/usr/bin/env bash
# C10 of docs/plans/2026-09-19-ai-first-companion.md — read-only "landed and live" gate.
set -u; . "$(dirname "$0")/live-lib.sh"
PR="${1:-}"
if [ -n "$PR" ]; then
  IFS='|' read -r st merged_at _ <<< "$(pr_info "$PR")"
  case "$st $merged_at" in MERGED*) ok "PR #$PR merged ($st $merged_at)" ;; *) bad "PR #$PR not merged ($st $merged_at)" ;; esac
fi
main_sha=$(cd "$REPO" && git fetch -q origin main && git rev-parse origin/main)
vcfg=$(vault_cfg vercel_token); IFS='|' read -r _ ready_sha _ <<< "$(vercel_ready "$vcfg" 5)"
[ -n "$ready_sha" ] && [ "$ready_sha" = "$main_sha" ] && ok "Vercel production READY at main $main_sha" \
  || bad "Vercel READY sha '$ready_sha' != origin/main $main_sha"
check_coach_401 "POST /api/coach unauthenticated"
[ -z "$(vercel_env_diff "$vcfg" "TYPESAFE_API_KEY")" ] && ok "TYPESAFE_API_KEY present on production (name only)" \
  || bad "TYPESAFE_API_KEY missing on production"
check_drift "" /tmp/ai-first-drift.txt
exit "$fail"
