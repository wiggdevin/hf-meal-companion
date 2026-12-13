/** Pure logic of the JADOS paired replay: guards, redaction, normalizing, diff, receipts. */
import { describe, expect, it } from "vitest";
import {
  assertLoopback, assertLoopbackDb, compareRuns, dayOffset, diffPaths, digest, icsFacts, jsonReceipt, markdownReceipt,
  normalize, parseArgs, redact, serverEnv, stableStringify, stepStatus, summarize,
} from "../../scripts/readiness/jados-journey.lib.mjs";

const LOCAL = { url: "http://127.0.0.1:54321", serviceKey: "local-service", anonKey: "local-anon" };
const step = (over: Record<string, unknown> = {}) => ({ case: "A1", path: "human", id: "A1-H1", title: "Sign up", input: "tap",
  expected: "in", actual: "ok", status: "PASS", persisted: null, anchor: "2026-12-12", ...over });
const receipt = (over: Record<string, unknown> = {}) => ({ label: "baseline", date: "2026-12-12", seed: "s", commit: "abc",
  origin: "http://localhost:3000", backend: "127.0.0.1:54321", agentPath: "mcp", model: "none", cleanup: "ok",
  steps: [step()], comparisons: [], gaps: [], tools: [], issues: [], ...over });

describe("guards", () => {
  it.each(["https://abc.supabase.co", "http://192.168.1.4:54321", "http://127.0.0.1.evil.test", "https://127.0.0.1",
    "http://user:pass@127.0.0.1:54321", "", "not a url"])("refuses %s", (url) => {
    expect(() => assertLoopback(url)).toThrow();
  });
  it("accepts the local stack", () => {
    expect(assertLoopback("http://localhost:54321").port).toBe("54321");
    expect(assertLoopbackDb("postgresql://u:p@127.0.0.1:54322/postgres")).toBe("127.0.0.1");
  });
  it("refuses a remote database", () => {
    expect(() => assertLoopbackDb("postgresql://u:p@db.example.test:5432/postgres")).toThrow(/non-local/);
  });
  it("never passes a parent's backend or model key to the server", () => {
    const parent = { PATH: "/bin", SUPABASE_URL: "https://prod.example.test", SUPABASE_SERVICE_ROLE_KEY: "prod",
      OPENROUTER_API_KEY: "paid", TYPESAFE_API_KEY: "paid", SOME_NEW_VENDOR_KEY: "paid", VERCEL_TOKEN: "x" };
    const env = serverEnv(parent, LOCAL, { COACH_ENABLED: "1", OPENAI_API_KEY: "paid" }) as Record<string, string>;
    expect(Object.values(env)).not.toEqual(expect.arrayContaining(["paid"]));
    expect(JSON.stringify(env)).not.toMatch(/prod|VERCEL/);
    expect(env).toMatchObject({ PATH: "/bin", SUPABASE_URL: LOCAL.url, COACH_ENABLED: "1" });
  });
  it("refuses a remote stack and a remote override", () => {
    expect(() => serverEnv({}, { ...LOCAL, url: "https://abc.supabase.co" })).toThrow();
    expect(() => serverEnv({}, LOCAL, { NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" })).toThrow();
  });
});

describe("arguments", () => {
  it("reads flags", () => {
    expect(parseArgs(["--baseline", "--runs", "2", "--seed", "x"])).toEqual({ baseline: true, port: 3000, seed: "x", runs: 2 });
  });
  it.each([["--port", "80"], ["--runs", "9"], ["--runs"], ["--prod"]])("rejects %s %s", (...argv) => {
    expect(() => parseArgs(argv.filter(Boolean))).toThrow();
  });
});

describe("redaction and normalizing", () => {
  it("removes tokens, links, keys and exact secrets", () => {
    const token = `smc_${"a".repeat(24)}`;
    const text = redact(`Bearer abc.def ${token} http://x/?token_hash=zzz postgres://u:p@h/db pass1`, ["pass1"]);
    expect(text).not.toMatch(/abc\.def|aaaa|zzz|u:p|pass1/);
  });
  it("drops run-specific values and turns dates into offsets", () => {
    const row = { id: "1", updated_at: "x", slot: "meal-2", local_date: "2026-12-14",
      note: "a@example.test 11111111-1111-4111-8111-111111111111" };
    expect(normalize([row], { anchor: "2026-12-12" })).toEqual([{ slot: "meal-2", local_date: "D+2", note: "<email> <uuid>" }]);
  });
  it("counts day offsets across a month end", () => {
    expect([dayOffset("2026-12-31", "2027-01-01"), dayOffset("2026-12-31", "2026-12-31"), dayOffset("2026-12-31", "2026-12-30")])
      .toEqual(["D+1", "D0", "D-1"]);
  });
});

describe("comparison", () => {
  it("names every differing path", () => {
    expect(diffPaths({ a: [1, 2], b: { c: 1 } }, { a: [1, 3, 4], b: { c: 1 } })).toEqual(["a[1]", "a[2]"]);
    expect(diffPaths({ a: null }, { a: {} })).toEqual(["a"]);
    expect(diffPaths({ a: 1 }, { a: 1 })).toEqual([]);
  });
  it("digests content, not key order", () => {
    expect(digest({ a: 1, b: 2 })).toBe(digest({ b: 2, a: 1 }));
    expect(stableStringify({ b: undefined, a: 1 })).toBe('{"a":1,"b":null}');
  });
  it("agrees for the same journey on two days, and differs on a changed row or status", () => {
    const first = receipt({ steps: [step({ actual: "planned 2026-12-12", persisted: { id: "1", local_date: "2026-12-12" } })] });
    const later = receipt({ steps: [step({ anchor: "2026-12-13", actual: "planned 2026-12-13", persisted: { id: "2", local_date: "2026-12-13" } })] });
    expect(compareRuns(first, later).agree).toBe(true);
    expect(compareRuns(first, receipt({ steps: [step({ ...later.steps[0], persisted: { local_date: "2026-12-14" } })] })).differences)
      .toEqual(["steps[0].persisted.local_date"]);
    expect(compareRuns(receipt(), receipt({ steps: [step({ status: "FAIL" })] })).agree).toBe(false);
  });
});

describe("receipts", () => {
  it("never turns an unproven step into a pass", () => {
    expect([stepStatus({}), stepStatus({ pass: true }), stepStatus({ pass: true, gap: "x" }), stepStatus({ gap: "x", blocked: "y" })])
      .toEqual(["FAIL", "PASS", "GAP", "BLOCKED"]);
  });
  it("counts per case and path, and writes both receipts with one digest", () => {
    const r = receipt({ steps: [step(), step({ path: "agent", id: "A1-G1", status: "GAP", actual: "a | b" })], gaps: ["no swap tool"] });
    expect(summarize(r.steps)["A1/agent"]).toEqual({ PASS: 0, FAIL: 0, GAP: 1, BLOCKED: 0 });
    const md = markdownReceipt(r);
    expect(md).toContain("a \\| b");
    expect(md).toContain("no swap tool");
    expect(md).toContain(jsonReceipt(r).digest);
  });
  it("reads a calendar file", () => {
    const ics = ["BEGIN:VEVENT", "UID:meal-1", " @x", "DTSTART:20260101T080000", "BEGIN:VALARM", "END:VALARM", "END:VEVENT"].join("\r\n");
    expect(icsFacts(ics)).toEqual({ events: 1, alarms: 1, uids: ["meal-1@x"], starts: ["20260101T080000"], zones: [] });
  });
});
