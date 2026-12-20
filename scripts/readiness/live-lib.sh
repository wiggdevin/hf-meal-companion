#!/usr/bin/env bash
# Shared read-only production gate helpers for scripts/readiness/*.sh.
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PROJECT_ID="prj_qOr6rQOZ5yfCd5VxB227apmg6pvF"; TEAM_ID="team_ZovXSbiQdKR8CvRpDYfAzbAr"
PROD_URL="https://hf-mc-3320b3f7.vercel.app"; SUPABASE_REF="fivatgdpuenszxxnijpc"
fail=0; LIVE_TMP=$(mktemp -d); chmod 700 "$LIVE_TMP"; trap 'rm -rf "$LIVE_TMP"' EXIT
ok() { printf 'PASS  %s\n' "$1"; }; bad() { printf 'FAIL  %s\n' "$1"; fail=1; }; skip() { printf 'SKIP  %s\n' "$1"; }
redact() { sed -E 's#(://)[^/@[:space:]]+@#\1***@#g'; }
tmp_secret() { local f; f=$(mktemp "$LIVE_TMP/XXXXXX"); chmod 600 "$f"; printf '%s' "$f"; }
auth_cfg() { local f; f=$(tmp_secret); printf 'header = "Authorization: Bearer %s"\n' "$1" > "$f"; printf '%s' "$f"; }
vault_cfg() { auth_cfg "$(zsvault get "$1" 2>/dev/null | tr -d '\n')"; }
http_status() { curl -sS -o /dev/null -w '%{http_code}' "$1"; }
expect_code() { local c; c=$(http_status "$2"); [ "$c" = "$3" ] && ok "$1 -> $3" || bad "$1 -> $c (want $3)"; }
check_coach_401() {
  local c; c=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$PROD_URL/api/coach" \
    -H 'Content-Type: application/json' -d '{"message":"hi"}')
  [ "$c" = "401" ] && ok "$1 -> 401" || bad "$1 -> $c (expected 401)"; }
hdr_code_loc() {
  local h; h=$(curl -sS -D - -o /dev/null "$1")
  printf '%s|%s\n' "$(printf '%s' "$h" | head -1 | tr -d '\r' | awk '{print $2}')" \
    "$(printf '%s' "$h" | grep -i '^location:' | tail -1 | tr -d '\r' | sed -E 's/^[Ll]ocation:[[:space:]]*//' | redact)"
}
pr_info() {
  (cd "$REPO" && gh pr view "$1" --json state,mergedAt,mergeCommit 2>/dev/null) | python3 -c 'import json,sys
try: d=json.load(sys.stdin)
except Exception: d={}
print("|".join([d.get("state") or "", d.get("mergedAt") or "", (d.get("mergeCommit") or {}).get("oid") or ""]))' 2>/dev/null
}
pr_ancestor() {
  local st ms; IFS='|' read -r st _ ms <<< "$(pr_info "$1")"
  PR_STATE="$st"; PR_SHA="$ms"
  [ "$st" = "MERGED" ] && [ -n "$ms" ] && (cd "$REPO" && git merge-base --is-ancestor "$ms" "$2" 2>/dev/null)
}
vercel_ready() {
  curl -sS -K "$1" "https://api.vercel.com/v6/deployments?projectId=$PROJECT_ID&teamId=$TEAM_ID&target=production&limit=$2" \
    | python3 -c 'import json,sys
try: ds=json.load(sys.stdin).get("deployments") or []
except Exception: ds=[]
lim=int(sys.argv[1])
for x in (ds[:1] if lim==1 else ds):
    st=x.get("state") or x.get("readyState") or ""
    if lim==1 or st=="READY":
        print("|".join([st,(x.get("meta") or {}).get("githubCommitSha") or "",x.get("url") or ""])); break
else: print("||")' "$2" 2>/dev/null
}
vercel_env_diff() {
  curl -sS -K "$1" "https://api.vercel.com/v9/projects/$PROJECT_ID/env?teamId=$TEAM_ID" | python3 -c 'import json,sys
req,forb=sys.argv[1].split(),sys.argv[2].split()
try: d=json.load(sys.stdin)
except Exception: d={}
prod={e.get("key") for e in d.get("envs") or [] if "production" in (e.get("target") or [])}
m=[k for k in req if k not in prod]; f=[k for k in forb if k in prod]
print("; ".join([*([f"missing:{chr(44).join(m)}"] if m else []), *([f"forbidden:{chr(44).join(f)}"] if f else [])]))' \
  "$2" "${3:-}" 2>/dev/null
}
sb_query() {
  curl -sS -K "$1" -H 'Content-Type: application/json' -X POST "https://api.supabase.com/v1/projects/$2/database/query" \
    --data "$(python3 -c 'import json,sys; print(json.dumps({"query": sys.argv[1]}))' "$3")"
}
check_migrations() {
  local lbl="$1" vers="$2" strict="${3:-0}" tok v in_list="" cfg resp verdict
  [ -n "$vers" ] || { skip "$lbl no migrations specified"; return; }
  tok="$(zsvault get supabase_access_token 2>/dev/null | tr -d '\n')"
  [ -n "$tok" ] || [ "$strict" = "1" ] || { skip "$lbl migration check (supabase_access_token unavailable)"; return; }
  for v in $vers; do
    case "$v" in ''|*[!0-9]*) bad "$lbl invalid migration version token '$v'"; return ;; esac
    in_list="${in_list:+$in_list,}'$v'"
  done
  cfg=$(auth_cfg "$tok")
  resp=$(sb_query "$cfg" "$SUPABASE_REF" "select version from supabase_migrations.schema_migrations where version in ($in_list);")
  verdict=$(python3 -c 'import json,sys
try: rows=json.loads(sys.argv[1]); have={str(r.get("version")) for r in rows} if isinstance(rows,list) else None
except Exception: have=None
miss=[] if have is None else [v for v in sys.argv[2].split() if v not in have]
print("ERROR" if have is None else ("MISSING:"+",".join(miss)) if miss else "OK")' "$resp" "$vers" 2>/dev/null)
  case "$verdict" in OK) ok "$lbl migrations present on production: $vers" ;;
    *) [ "$strict" = "1" ] && bad "$lbl one or more required migrations are absent" || bad "$lbl migration check: ${verdict:-err}" ;;
  esac
}
check_drift() {
  local lbl="$1" log="$2" ref="${3:-}" tok=""
  [ -n "$ref" ] && tok="$(zsvault get supabase_access_token | tr -d '\n')"
  if (cd "$REPO" && { [ -z "$ref" ] && pnpm exec tsx scripts/check-migration-drift.ts \
    || SUPABASE_PROJECT_REF="$ref" SUPABASE_ACCESS_TOKEN="$tok" pnpm exec tsx scripts/check-migration-drift.ts; } \
    >"$log" 2>&1); then ok "$lbl migration drift check clean"
  else bad "$lbl migration drift check failed (see $log)"; fi
}
finish_gate() { [ "$fail" -eq 0 ] && printf 'RESULT: PASS\n' || printf 'RESULT: FAIL\n'; exit "$fail"; }
