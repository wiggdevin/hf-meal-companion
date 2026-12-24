#!/usr/bin/env python3
"""Production alerts (OD02) as GitHub issues (`ops-alert`), run hourly by ops-check.yml.

Usage: python3 scripts/ops-check.py [--test-alert <rule>]
Env: HEALTH_URL, SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF, GITHUB_TOKEN, GITHUB_REPOSITORY.
"""
from __future__ import annotations
import argparse, datetime as dt, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request

LABEL, DEFAULT_HEALTH_URL = "ops-alert", "https://hf-mc-3320b3f7.vercel.app"
BACKUP_MAX_AGE, REOPEN_WINDOW = dt.timedelta(hours=36), dt.timedelta(hours=2)
HEALTH_ATTEMPTS, HEALTH_PAUSE_SECONDS = 3, 20
SPEND_ALERT_SHARE, GROUNDING_MONTHLY_QUERIES, ACCOUNT_ROWS = 0.60, 5000, 100
GROUNDING_COST_PER_QUERY_USD = 0.014
SPEND_CAPS = {"global": ("AI_GLOBAL_DAILY_SPEND_CAP_USD", 50.0),
              "background": ("AI_BACKGROUND_DAILY_SPEND_CAP_USD", 10.0),
              "account": ("AI_DAILY_SPEND_CAP_USD", 2.0)}
SPEND_SHARE = ("AI_INTERACTIVE_SHARE", 0.7)
TITLES = {
    "health": "Alert: production health check failing", "backup-json": "Alert: JSON backup is stale",
    "backup-hosted": "Alert: hosted database backup is stale", "job-pass": "Alert: a background job pass did not finish",
    "ai-spend": "Alert: AI spend is over 60% of a daily cap", "grounding": "Alert: search grounding is past the free monthly queries",
}
_TS, _DAY = "'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'", "(now() at time zone 'utc')::date"
STATE_QUERY = f"""with newest as (select distinct on (job) job, period, done, pass_started_at from public.job_cursors
  where pass_started_at > now() - interval '7 days' order by job, pass_started_at desc)
select json_build_object(
  'now', to_char(now() at time zone 'utc', {_TS}),
  'backup_ok_at', (select to_char(max(finished_at) at time zone 'utc', {_TS}) from public.backup_runs where status = 'ok'),
  'hosted_at', (select to_char(max(created_at) at time zone 'utc', {_TS}) from storage.objects
    where bucket_id = 'backups' and name like 'hosted/%/receipt.json'),
  'unfinished', (select coalesce(json_agg(json_build_object('job', job, 'period', period,
    'started', to_char(pass_started_at at time zone 'utc', {_TS})) order by job), '[]'::json)
    from newest where not done and pass_started_at < now() - interval '12 hours'),
  'spend_global', (select coalesce(sum(spent_usd), 0) from public.ai_spend_global_days where day = {_DAY})
    + (select coalesce(sum(amount_usd), 0) from public.ai_spend_reservations where day = {_DAY} and settled_at is null),
  'spend_background', (select coalesce(sum(coalesce(actual_usd, amount_usd)), 0) from public.ai_spend_reservations
    where day = {_DAY} and background),
  'spend_accounts', (select coalesce(json_agg(committed order by committed desc), '[]'::json) from (
    select coalesce(d.spent_usd, 0) + coalesce(h.held, 0) as committed
    from (select user_id, spent_usd from public.ai_spend_user_days where day = {_DAY}) d
    full join (select user_id, sum(amount_usd) as held from public.ai_spend_reservations
      where day = {_DAY} and settled_at is null group by user_id) h on h.user_id = d.user_id
    order by committed desc limit {ACCOUNT_ROWS}) a),
  'lookup_month_cost', (select coalesce(sum(greatest(cost_estimate, 0)), 0) from public.ai_calls
    where purpose = 'lookup' and created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc')) as state;"""
_PLAIN_DECIMAL = re.compile(r"\d{1,9}(\.\d{1,9})?")

def parse_time(value):
    if value is None: return None
    text = str(value).replace(" ", "T")
    text = text[:-1] + "+00:00" if text.endswith("Z") else text
    text += ":00" if len(text) >= 3 and text[-3] in "+-" and text[-2:].isdigit() else ""
    parsed = dt.datetime.fromisoformat(re.sub(r"\.(\d+)", lambda m: "." + (m.group(1) + "000000")[:6], text, count=1))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=dt.timezone.utc)

def hours(delta): return int(delta.total_seconds() // 3600)
def usd(value): return f"${float(value):,.2f}"

def health_findings(probes):
    if any(st == 200 and isinstance(b, dict) and b.get("ok") is True for st, b in probes): return {"health": None}
    lines = [f"- attempt {i}: {'no response' if st is None else f'HTTP {st}'}, "
             f"db {b.get('db') if isinstance(b, dict) and b.get('db') in ('ok', 'down') else 'unknown'}"
             for i, (st, b) in enumerate(probes, 1)]
    return {"health": "`GET /api/health` failed every attempt.\n\n" + "\n".join(lines)}

def _age_msg(label, unit, stamp, now):
    return f"{label} {hours(now - stamp)} h {unit} ({stamp:%Y-%m-%d %H:%M} UTC); the limit is {hours(BACKUP_MAX_AGE)} h."

def state_findings(state, caps=None):
    now, caps = parse_time(state["now"]), caps or spend_caps({})
    backup_ok, hosted, unfinished = parse_time(state.get("backup_ok_at")), parse_time(state.get("hosted_at")), state.get("unfinished") or []
    return {
        "backup-json": ("No `backup_runs` row has finished with status ok." if backup_ok is None
                        else _age_msg("The newest successful JSON backup finished", "ago", backup_ok, now)
                        if now - backup_ok > BACKUP_MAX_AGE else None),
        "backup-hosted": (_age_msg("The newest hosted encrypted backup is", "old", hosted, now)
                          if hosted is not None and now - hosted > BACKUP_MAX_AGE else None),
        "job-pass": ("These `job_cursors` passes are still not done:\n\n" + "\n".join(
            f"- `{r['job']}` period `{r['period']}`, started {hours(now - parse_time(r['started']))} h ago"
            for r in unfinished) if unfinished else None),
        **spend_findings(state, caps),
    }

def _plain_decimal(raw):
    text = (raw or "").strip()
    return val if _PLAIN_DECIMAL.fullmatch(text) and (val := float(text)) <= 1_000_000 else None
def interactive_share(env):
    val = None if (raw := _plain_decimal(env.get(SPEND_SHARE[0]))) is None else round(raw, 6)
    return val if val is not None and 0 < val <= 1 else SPEND_SHARE[1]
def spend_caps(env):
    caps = {k: (d if (v := _plain_decimal(env.get(n))) is None else v) for k, (n, d) in SPEND_CAPS.items()}
    caps["background"] = min(caps["background"], round(caps["global"] * (1 - interactive_share(env)), 6))
    return caps

def spend_findings(state, caps):
    pct = round(100 * SPEND_ALERT_SHARE)
    lines = [f"- {label}: {usd(spent)} of the {usd(caps[key])} cap ({round(100 * spent / caps[key])} %)"
             for key, label in (("global", "All accounts"), ("background", "Background work"))
             if caps[key] > 0 and (spent := float(state.get(f"spend_{key}") or 0)) > SPEND_ALERT_SHARE * caps[key]]
    cap = caps["account"]
    over = [float(v) for v in state.get("spend_accounts") or [] if cap > 0 and float(v) > SPEND_ALERT_SHARE * cap]
    if over:
        cnt = f"{len(over)}+" if len(over) >= ACCOUNT_ROWS else str(len(over))
        lines.append(f"- {cnt} account{'s' if len(over) != 1 else ''} over {pct} % of the {usd(cap)} "
                     f"account cap (highest {usd(max(over))})")
    queries = int(float(state.get("lookup_month_cost") or 0) / GROUNDING_COST_PER_QUERY_USD)
    return {
        "ai-spend": (f"Today's committed AI spend (UTC day, settled cost plus open holds) is over {pct} % of a cap:\n\n"
                     + "\n".join(lines)) if lines else None,
        "grounding": (f"The `lookup` lane has run up to {queries:,} search queries this UTC month (an upper bound from its "
                      f"recorded cost); {GROUNDING_MONTHLY_QUERIES:,} a month are free, then $14 per 1,000.")
                      if queries > GROUNDING_MONTHLY_QUERIES else None,
    }

def test_samples(now):
    old = (now - dt.timedelta(hours=48)).isoformat()
    state = {"now": now.isoformat(), "backup_ok_at": old, "hosted_at": old,
             "unfinished": [{"job": "estimate", "period": f"{now:%Y-%m-%d}", "started": old}],
             "spend_global": 40, "spend_background": 7, "spend_accounts": [1.5, 0.2], "lookup_month_cost": 80}
    return {**state_findings(state, {k: d for k, (_, d) in SPEND_CAPS.items()}),
            **health_findings([(503, {"ok": False, "db": "down"})] * HEALTH_ATTEMPTS)}

def request_json(url, headers=None, body=None, method=None, timeout=30):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json", **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        return resp.status, (json.loads(raw) if raw else None)

def probe_health(base_url, attempts=HEALTH_ATTEMPTS, pause=HEALTH_PAUSE_SECONDS, sleep=time.sleep):
    probes = []
    for attempt in range(attempts):
        try: status, body = request_json(f"{base_url.rstrip('/')}/api/health", timeout=15)
        except urllib.error.HTTPError as err:
            status, body = err.code, None
            try: body = json.loads(err.read() or b"null")
            except ValueError: pass
        except ValueError: status, body = 200, None
        except Exception: status, body = None, None  # noqa: BLE001 — network/TLS failures map to "no response".
        probes.append((status, body))
        if status == 200 and isinstance(body, dict) and body.get("ok") is True: break
        if attempt + 1 < attempts: sleep(pause)
    return probes

class ManagementApiRefused(RuntimeError):
    """A refused request, cut down to what a public log may show: a fixed endpoint name and the status."""
    def __init__(self, status): super().__init__(f"Management API database query: HTTP {status}")

def read_state(ref, token):
    try:
        status, rows = request_json(f"https://api.supabase.com/v1/projects/{ref}/database/query",
                                    {"Authorization": f"Bearer {token}"}, {"query": STATE_QUERY}, "POST")
    except urllib.error.HTTPError as err:
        err.close()  # An open one can end in a Python 3.14 ResourceWarning that prints the reason text.
        raise ManagementApiRefused(err.code) from None
    if status not in (200, 201) or not isinstance(rows, list) or len(rows) != 1:
        raise RuntimeError("Management API returned an unexpected answer")
    return json.loads(s) if isinstance(s := rows[0]["state"], str) else s

class GitHub:
    def __init__(self, repo, token, call=request_json):
        self.repo, self.call = repo, call
        self.headers = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
                        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "ops-check-workflow"}

    def api(self, path, body=None, method=None):
        return self.call(f"https://api.github.com/repos/{self.repo}{path}", self.headers, body, method)[1]

    def ensure_label(self):
        try:
            self.api("/labels", {"name": LABEL, "color": "b60205", "description": "Opened and closed by scripts/ops-check.py"}, "POST")
        except urllib.error.HTTPError as err:
            if err.code != 422: raise

    def _close(self, number, comment):
        self.api(f"/issues/{number}/comments", {"body": comment}, "POST")
        self.api(f"/issues/{number}", {"state": "closed", "state_reason": "completed"}, "PATCH")

    def alert_issues(self):
        issues = []
        for page in range(1, 11):
            qs = urllib.parse.urlencode({"labels": LABEL, "state": "all", "per_page": 100, "page": page,
                                         "sort": "updated", "direction": "desc"})
            batch = self.api(f"/issues?{qs}")
            issues += [i for i in batch if "pull_request" not in i]
            if len(batch) < 100: break
        return issues

    def _open(self, title, text):
        return self.api("/issues", {"title": title, "body": text, "labels": [LABEL]}, "POST")
    def sync(self, findings, now, run_url):
        self.ensure_label()
        issues, actions = self.alert_issues(), []
        for key, body in findings.items():
            title = TITLES[key]
            same = sorted((i for i in issues if i["title"] == title), key=lambda i: i["number"])
            open_issue = next((i for i in same if i["state"] == "open"), None)
            if body is None:
                if open_issue:
                    self._close(open_issue["number"], f"Cleared at {now:%Y-%m-%d %H:%M} UTC ({run_url}).")
                    actions.append(f"closed #{open_issue['number']} ({key})")
                continue
            text = f"{body}\n\nLast checked {now:%Y-%m-%d %H:%M} UTC by [ops check]({run_url})."
            if open_issue:
                self.api(f"/issues/{open_issue['number']}", {"body": text}, "PATCH")
                actions.append(f"updated #{open_issue['number']} ({key})")
            elif recent := [i for i in same if i.get("closed_at") and now - parse_time(i["closed_at"]) < REOPEN_WINDOW]:
                self.api(f"/issues/{recent[-1]['number']}", {"state": "open", "body": text}, "PATCH")
                actions.append(f"reopened #{recent[-1]['number']} ({key})")
            else:
                created = self._open(title, text)
                if LABEL not in [l.get("name") for l in created.get("labels", [])]:
                    raise RuntimeError(f"issue #{created['number']} was created without the {LABEL} label")
                actions.append(f"opened #{created['number']} ({key})")
        return actions
    def test_alert(self, rule, body, now, run_url):
        self.ensure_label()
        text = (f"Test of the `{rule}` rule; nothing is wrong. The real alert would read:\n\n{body}\n\n"
                f"Filed {now:%Y-%m-%d %H:%M} UTC by [ops check]({run_url}).")
        num = self._open(f"Test alert: {rule}", text)["number"]
        self._close(num, "Test alert, closed by the same run.")
        return [f"opened and closed test #{num} ({rule})"]

def run_url_for(env, repo):
    return f"{env.get('GITHUB_SERVER_URL', 'https://github.com')}/{repo}/actions/runs/{env.get('GITHUB_RUN_ID', '')}"

def _emit_actions(env, action, kind):
    repo, gh_token = env.get("GITHUB_REPOSITORY"), env.get("GITHUB_TOKEN")
    if not repo or not gh_token: return print(f"ops check: GITHUB_TOKEN / GITHUB_REPOSITORY not set, {kind} not filed")
    for line in action(GitHub(repo, gh_token), run_url_for(env, repo)): print(f"ops check: {line}")
def run_test_alert(rule, env, now):
    body = test_samples(now)[rule]
    print(f"ops check: test alert {rule}:\n{body}")
    _emit_actions(env, lambda gh, url: gh.test_alert(rule, body, now, url), "test issue")
    return 0

def main(argv=None):
    parser = argparse.ArgumentParser(description="Production alerts as GitHub issues (OD02).")
    parser.add_argument("--test-alert", choices=sorted(TITLES), metavar="RULE",
                        help=f"file and close one test issue for a rule: {', '.join(sorted(TITLES))}")
    args, env, now = parser.parse_args(argv), os.environ, dt.datetime.now(dt.timezone.utc)
    if args.test_alert: return run_test_alert(args.test_alert, env, now)
    failed = False
    findings = health_findings(probe_health(env.get("HEALTH_URL") or DEFAULT_HEALTH_URL))
    if (token := env.get("SUPABASE_ACCESS_TOKEN")) and (ref := env.get("SUPABASE_PROJECT_REF")):
        try: findings.update(state_findings(read_state(ref, token), spend_caps(env)))
        except Exception as err:  # noqa: BLE001 — never print response body or headers.
            reason = str(err) if isinstance(err, ManagementApiRefused) else type(err).__name__
            print(f"ops check: database state unreadable ({reason}); its issues are unchanged")
            failed = True
    else: print("ops check: database checks skipped (SUPABASE_ACCESS_TOKEN / SUPABASE_PROJECT_REF not set)")
    for key, body in findings.items(): print(f"ops check: {key}: {'ALERT' if body else 'ok'}")
    _emit_actions(env, lambda gh, url: gh.sync(findings, now, url), "issues")
    return 1 if failed else 0

if __name__ == "__main__": sys.exit(main())
