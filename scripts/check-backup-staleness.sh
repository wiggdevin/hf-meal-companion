#!/usr/bin/env bash
# Alert if the newest retained backup under [dest] is missing or older than [max_age_hours] (default 36).
set -euo pipefail

DEST="${1:-${HOME}/Backups/supabase/meal-companion}"
MAX_AGE_HOURS="${2:-36}"
NEWEST=""
NEWEST_MTIME=-1
while IFS= read -r -d '' f; do
  mt="$(stat -c '%Y' "$f" 2>/dev/null || stat -f '%m' "$f")"
  if [ "$mt" -gt "$NEWEST_MTIME" ]; then NEWEST_MTIME="$mt"; NEWEST="$f"; fi
done < <(find "$DEST" -maxdepth 1 -type f -name '*.sql' -print0 2>/dev/null)

if [ -z "$NEWEST" ]; then echo "ALERT: no backup dump found under ${DEST}" >&2; exit 1; fi
AGE_HOURS=$(( ($(date +%s) - NEWEST_MTIME) / 3600 ))
if [ "$AGE_HOURS" -gt "$MAX_AGE_HOURS" ]; then
  echo "ALERT: newest backup (${NEWEST}) is ${AGE_HOURS}h old, older than the ${MAX_AGE_HOURS}h staleness threshold" >&2
  exit 1
fi
echo "ok: newest backup (${NEWEST}) is ${AGE_HOURS}h old"
