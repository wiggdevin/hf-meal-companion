#!/usr/bin/env bash
# Usage: restore-to-branch.sh <dump.sql> --confirm <branch-ref-or-smc_restore_name>
set -euo pipefail
set +x
exec /usr/bin/python3 "$(dirname "$0")/lib/database_backup.py" restore "$@"
