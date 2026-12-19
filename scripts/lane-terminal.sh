#!/usr/bin/env bash
# Open a Terminal window in a lane worktree and launch Claude Code via a temp runner script.
set -euo pipefail
S="${1:?worktree suffix, e.g. F or p0-A}"
PF="${2:-}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
W="$ROOT/../meal-companion-$S"
[ -d "$W" ] || { echo "no worktree at $W" >&2; exit 1; }
MODEL="claude-fable-5-1"
RUNNER="$(mktemp -t "lane-$S.XXXXXX")"
{
  printf '#!/usr/bin/env bash\ncd %q || exit 1\nunset CLAUDE_CODE_CHILD_SESSION\nexport CLAUDE_CODE_FORCE_SESSION_PERSISTENCE=1\n' "$W"
  if [ -n "$PF" ]; then
    [ -f "$PF" ] || { echo "no prompt file $PF" >&2; exit 1; }
    printf 'exec claude --model %q "$(cat %q)"\n' "$MODEL" "$(cd "$(dirname "$PF")" && pwd)/$(basename "$PF")"
  else printf 'exec claude --model %q\n' "$MODEL"; fi
} > "$RUNNER"
chmod +x "$RUNNER"
osascript - "bash $RUNNER" <<'APPLESCRIPT'
on run argv
  tell application "Terminal"
    activate
    set t to do script ""
    delay 1.5
    do script (item 1 of argv) in t
  end tell
end run
APPLESCRIPT
echo "opened Terminal window in $W on $MODEL${PF:+ with prompt $PF} (runner $RUNNER)"
