"""scripts/ops-check.py (OD02): alert rules and the one-issue-per-outage sync, with no network."""
import contextlib, datetime as dt, importlib.util, io, unittest
from pathlib import Path
from unittest.mock import patch
spec = importlib.util.spec_from_file_location("ops_check", Path(__file__).resolve().parents[2] / "scripts/ops-check.py")
ops = importlib.util.module_from_spec(spec); spec.loader.exec_module(ops)
NOW, iso = dt.datetime(2026, 10, 17, 12, 0, tzinfo=dt.timezone.utc), lambda h: (NOW - dt.timedelta(hours=h)).isoformat()
class RulesTest(unittest.TestCase):
    def test_health_and_backup_rules(self):
        self.assertEqual(ops.health_findings([(503, {"ok": False}), (200, {"ok": True})]), {"health": None})
        body = ops.health_findings([(503, {"ok": False, "db": "down"}), (None, None), (200, {"ok": False})])["health"]
        for s in ("attempt 1: HTTP 503, db down", "attempt 2: no response, db unknown", "attempt 3: HTTP 200, db unknown"):
            self.assertIn(s, body)
        self.assertNotIn("secret", ops.health_findings([(500, {"ok": False, "db": "secret@example.com"})])["health"])
        clear = ops.state_findings({"now": NOW.isoformat(), "backup_ok_at": iso(10), "hosted_at": iso(30), "unfinished": []})
        self.assertEqual(clear, {k: None for k in ("backup-json", "backup-hosted", "job-pass", "ai-spend", "grounding")})
        found = ops.state_findings({"now": NOW.isoformat(), "backup_ok_at": iso(40), "hosted_at": iso(50),
                                    "unfinished": [{"job": "estimate", "period": "2026-10-16", "started": iso(27)}]})
        for k, t in (("backup-json", "40 h ago"), ("backup-hosted", "50 h old"),
                     ("job-pass", "`estimate` period `2026-10-16`, started 27 h ago")): self.assertIn(t, found[k])
        none = ops.state_findings({"now": NOW.isoformat(), "backup_ok_at": None, "hosted_at": None, "unfinished": None})
        self.assertIn("No `backup_runs` row", none["backup-json"])
        self.assertEqual((none["backup-hosted"], none["job-pass"]), (None, None))
    def test_spend_caps_grounding_and_state_integration(self):
        caps = {"global": 50.0, "background": 10.0, "account": 2.0}
        self.assertEqual(ops.spend_findings({"spend_global": 30, "spend_background": 6, "spend_accounts": [1.2, 0.1],
                                             "lookup_month_cost": 0}, caps), {"ai-spend": None, "grounding": None})
        for st, txt in (({"spend_global": 30.01}, "All accounts: $30.01 of the $50.00 cap (60 %)"),
                        ({"spend_background": 6.5}, "Background work: $6.50 of the $10.00 cap (65 %)"),
                        ({"spend_accounts": [1.9, 1.3, 0.5]}, "2 accounts over 60 % of the $2.00 account cap (highest $1.90)")):
            self.assertIn(txt, ops.spend_findings(st, caps)["ai-spend"])
        self.assertIn(f"{ops.ACCOUNT_ROWS}+ accounts",
                      ops.spend_findings({"spend_accounts": [1.5] * ops.ACCOUNT_ROWS}, caps)["ai-spend"])
        self.assertIsNone(ops.spend_findings({"spend_global": 1, "spend_accounts": [1]},
                                             {"global": 0.0, "background": 0.0, "account": 0.0})["ai-spend"])
        self.assertNotRegex(ops.spend_findings({"spend_accounts": [1.5]}, caps)["ai-spend"], r"[0-9a-f]{8}-[0-9a-f]{4}")
        self.assertEqual(ops.spend_caps({}), caps)
        self.assertEqual(ops.spend_caps({"AI_GLOBAL_DAILY_SPEND_CAP_USD": "20", "AI_DAILY_SPEND_CAP_USD": "junk",
                                         "AI_BACKGROUND_DAILY_SPEND_CAP_USD": ""}), {"global": 20.0, "background": 6.0, "account": 2.0})
        for k, v, want in (("AI_BACKGROUND_DAILY_SPEND_CAP_USD", "30", 15.0),
                           ("AI_INTERACTIVE_SHARE", "0.9", 5.0), ("AI_INTERACTIVE_SHARE", "1", 0.0)):
            self.assertEqual(ops.spend_caps({k: v})["background"], want)
        for bad in ("0", "-1", "0x1", "abc", "2", "NaN", "0.0000001"):
            self.assertEqual(ops.spend_caps({"AI_INTERACTIVE_SHARE": bad})["background"], 10.0, bad)
        for bad in ("0x20", "1e1", "-5", "Infinity"):
            self.assertEqual(ops.spend_caps({"AI_GLOBAL_DAILY_SPEND_CAP_USD": bad})["global"], 50.0, bad)
        self.assertIsNone(ops.spend_findings({"lookup_month_cost": 70}, caps)["grounding"])
        self.assertIn("up to 5,007 search queries", ops.spend_findings({"lookup_month_cost": 70.1}, caps)["grounding"])
        st = ops.state_findings({"now": NOW.isoformat(), "backup_ok_at": iso(1), "unfinished": [],
                                 "spend_global": 45, "lookup_month_cost": 1})
        self.assertIn("All accounts", st["ai-spend"]); self.assertIsNone(st["grounding"])
    def test_samples_timestamps_and_probe_health(self):
        samples = ops.test_samples(NOW); self.assertEqual(sorted(samples), sorted(ops.TITLES))
        for rule, body in samples.items(): self.assertTrue(body, rule)
        for text in ("2026-10-17 09:30:00+00", "2026-10-17T09:30:00Z", "2026-10-17T09:30:00.123456+00:00",
                     "2026-10-17 09:30:00.12345+00"):
            self.assertEqual(ops.parse_time(text).replace(microsecond=0), dt.datetime(2026, 10, 17, 9, 30, tzinfo=dt.timezone.utc))
        with patch.object(ops, "request_json", side_effect=ValueError("not json")):
            probes = ops.probe_health("https://example.test", attempts=1)
        self.assertEqual(probes, [(200, None)]); self.assertIn("HTTP 200", ops.health_findings(probes)["health"])
        answers, pauses = iter([(503, {"ok": False}), (200, {"ok": True}), (503, None)]), []
        with patch.object(ops, "request_json", side_effect=lambda *a, **k: next(answers)):
            probes = ops.probe_health("https://example.test/", sleep=pauses.append)
        self.assertEqual((len(probes), pauses), (2, [ops.HEALTH_PAUSE_SECONDS]))
class RefusedRequestTest(unittest.TestCase):
    def run_main(self, error):
        """main() with a healthy site and a management API that raises error(url): the exit code and every printed line."""
        def urlopen(req, timeout=None):
            if req.full_url == "https://health.test/api/health":
                answer = io.BytesIO(b'{"ok": true, "db": "ok"}'); answer.status = 200
                return answer
            self.assertEqual(req.full_url, "https://api.supabase.com/v1/projects/fake-ref/database/query")
            self.assertEqual(req.get_header("Authorization"), "Bearer fake-key")
            raise error(req.full_url)
        env = {"HEALTH_URL": "https://health.test", "SUPABASE_ACCESS_TOKEN": "fake-key", "SUPABASE_PROJECT_REF": "fake-ref"}
        out = io.StringIO()
        with (patch.object(ops.urllib.request, "urlopen", urlopen), patch.dict(ops.os.environ, env, clear=True),
              contextlib.redirect_stdout(out), contextlib.redirect_stderr(out)):
            code = ops.main([])
        return code, out.getvalue().splitlines()
    def test_refusal_reports_the_endpoint_name_and_status_only(self):
        rest = ["ops check: health: ok", "ops check: GITHUB_TOKEN / GITHUB_REPOSITORY not set, issues not filed"]
        for status in (400, 401, 403, 429, 503):
            refused = lambda url: ops.urllib.error.HTTPError(url, status, "fake-reason", {"X-Fake": "fake-header"},
                                                             io.BytesIO(b'{"message": "fake-body"}'))
            line = f"ops check: database state unreadable (Management API database query: HTTP {status}); its issues are unchanged"
            self.assertEqual(self.run_main(refused), (1, [line, *rest]))
        line = "ops check: database state unreadable (URLError); its issues are unchanged"
        self.assertEqual(self.run_main(lambda url: ops.urllib.error.URLError(f"fake-reason {url}")), (1, [line, *rest]))
class FakeIssues:
    def __init__(self, issues, labelled=True): self.issues, self.labelled, self.calls = issues, labelled, []
    def __call__(self, url, headers, body, method):
        path = url.split("/repos/owner/repo", 1)[1]; self.calls.append((method or "GET", path.split("?")[0], body))
        if method is None: return 200, [dict(i) for i in self.issues]
        if method == "POST" and path == "/labels": raise ops.urllib.error.HTTPError(url, 422, "exists", {}, None)
        if method == "POST" and path == "/issues":
            c = {"number": 99, "title": body["title"], "state": "open",
                 "labels": [{"name": n} for n in body["labels"]] if self.labelled else []}
            self.issues.append(c); return 201, c
        return 200, {}
class IssueSyncTest(unittest.TestCase):
    def sync(self, issues, findings, labelled=True):
        fake = FakeIssues(issues, labelled)
        return (ops.GitHub("owner/repo", "token", fake).sync(findings, NOW, "https://run"),
                [c for c in fake.calls if c[0] != "GET" and c[1] != "/labels"])
    def test_alert_issues_and_cli_no_production_read(self):
        for rule in ops.TITLES:
            fake, body = FakeIssues([]), ops.test_samples(NOW)[rule]
            self.assertEqual(ops.GitHub("owner/repo", "token", fake).test_alert(rule, body, NOW, "https://run"),
                             [f"opened and closed test #99 ({rule})"])
            w = [c for c in fake.calls if c[1] != "/labels"]
            self.assertEqual([c[:2] for c in w], [("POST", "/issues"), ("POST", "/issues/99/comments"), ("PATCH", "/issues/99")])
            self.assertEqual((w[0][2]["title"], w[0][2]["labels"]), (f"Test alert: {rule}", [ops.LABEL]))
            self.assertNotIn(w[0][2]["title"], ops.TITLES.values()); self.assertIn(body, w[0][2]["body"])
            self.assertEqual(w[2][2], {"state": "closed", "state_reason": "completed"})
        fail = lambda *a, **k: self.fail("no production read")
        with (patch.object(ops, "read_state", fail), patch.object(ops, "probe_health", fail), patch.dict(ops.os.environ, {}, clear=False)):
            for name in ("GITHUB_TOKEN", "GITHUB_REPOSITORY"): ops.os.environ.pop(name, None)
            self.assertEqual(ops.main(["--test-alert", "grounding"]), 0)
    def test_sync_lifecycle_and_missing_label(self):
        with self.assertRaises(RuntimeError): self.sync([], {"health": "down"}, labelled=False)
        a, c = self.sync([], {"health": "down"})
        self.assertEqual((a, c[0][2]["labels"], c[0][2]["title"]), (["opened #99 (health)"], [ops.LABEL], ops.TITLES["health"]))
        a, c = self.sync([{"number": 5, "title": ops.TITLES["health"], "state": "open"}], {"health": "still down"})
        self.assertEqual((a, c), (["updated #5 (health)"], [("PATCH", "/issues/5", {"body": c[0][2]["body"]})]))
        self.assertIn("still down", c[0][2]["body"])
        a, c = self.sync([{"number": 5, "title": ops.TITLES["job-pass"], "state": "open"}], {"job-pass": None, "health": None})
        self.assertEqual((a, [x[:2] for x in c]), (["closed #5 (job-pass)"], [("POST", "/issues/5/comments"), ("PATCH", "/issues/5")]))
        for hrs, want in ((1, "reopened #7 (health)"), (5, "opened #99 (health)")):
            closed = {"number": 7, "title": ops.TITLES["health"], "state": "closed", "closed_at": iso(hrs)}
            self.assertEqual(self.sync([closed], {"health": "again"})[0], [want])
if __name__ == "__main__": unittest.main()
