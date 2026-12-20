#!/usr/bin/env bash
# Private, atomic PostgreSQL 17 SQL dump (credentials from env only).
set -euo pipefail
set +x
exec /usr/bin/python3 "$(dirname "$0")/lib/database_backup.py" backup "$@"
