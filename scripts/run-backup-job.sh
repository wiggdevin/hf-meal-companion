#!/usr/bin/env bash
# Non-interactive launchd backup entry point (retries skip when a dump <20h old exists).
set -euo pipefail
set +x
export PATH="${HOME}/bin:/opt/homebrew/bin:/usr/bin:/bin"
export PG_BIN="/opt/homebrew/opt/postgresql@17/bin"
[ -n "${SUPABASE_DB_URL:-}" ] || export SUPABASE_DB_URL="$("${HOME}/bin/zsvault" get sasha_supabase_db_url)"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if "${ROOT}/scripts/check-backup-staleness.sh" "${HOME}/Backups/supabase/meal-companion" 20 >/dev/null 2>&1; then
  echo "skip: a backup from the last 20 hours exists"; exit 0
fi
"${ROOT}/scripts/backup.sh"
/usr/bin/python3 "${ROOT}/scripts/backup-storage.py"
"${ROOT}/scripts/check-backup-staleness.sh"
