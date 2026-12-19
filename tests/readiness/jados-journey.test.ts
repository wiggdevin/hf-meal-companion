/** Pure logic and deterministic MCP contracts for JADOS paired replays (agent, A5 training, A7 health, A8 community, lib). */
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { FOOD_DB } from "@/lib/food-db";
import { healthIngestBodySchema } from "@/lib/health/contract";
import { registerTools } from "@/lib/mcp/registry";
import { TOKEN_SCOPES } from "@/lib/mcp/scopes";
import { eatenSlotsSchema } from "@/lib/sync/plan-days-schema";
import { INTENT_TOOLS, missingIntents, parseMcpBody, requestIdFor, todaySummary, toolPayload }
  from "../../scripts/readiness/jados-journey.agent.mjs";
import { AVOIDED, COMMUNITY_INTENTS, CREATOR_POSTS, OWN_POST, PRIVATE, privateLeaks }
  from "../../scripts/readiness/jados-journey.community.mjs";
import { bodyFigures, HEALTH_INTENTS, healthPayload, zoneDay }
  from "../../scripts/readiness/jados-journey.health.mjs";
import { assertLoopback, assertLoopbackDb, compareRuns, dayOffset, diffPaths, digest, icsFacts,
  jsonReceipt, markdownReceipt, normalize, parseArgs, redact, serverEnv, stableStringify, stepStatus, summarize }
  from "../../scripts/readiness/jados-journey.lib.mjs";
import { TRAINING_INTENTS, watchPayload, weekFigures }
  from "../../scripts/readiness/jados-journey.training.mjs";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DATE = "2026-12-12", EATEN_AT = "2026-12-12T18:00:00.000Z", EPOCH = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const MARK = { eaten_at: EATEN_AT, changed_at: EATEN_AT, history_epoch: EPOCH, consumed: { baseMealId: "recipe:fixture-1",
  title: "Fixture bowl", components: [{ name: "Fixture bowl", qty: 1, unit: "whole", role: "free",
    macros: { kcal: 595, protein: 30, carbs: 70, fat: 20 } }] } };
type Handler = (input: Record<string, unknown>) => Promise<{ isError?: boolean; content: { text: string }[] }>;

function mcpTools(scopes: string[] = ["read", "log:write"]) {
  const handlers = new Map<string, Handler>();
  const rows: Record<string, unknown[]> = {
    user_settings: [{ user_id: USER, time_zone: "America/Denver" }],
    plan_days: [{ user_id: USER, local_date: DATE, eaten_slots: { "meal-2": MARK }, slot_notes: {}, item_overrides: {}, swaps: {} }],
    recipe_consumed_slot_state: [{ user_id: USER, local_date: DATE, slot_id: "meal-2", mark: MARK, history_epoch: EPOCH }],
  };
  const db = createClient("https://example.test", "fixture", { global: { fetch: async (url, init) => {
    const found = rows[new URL(String(url)).pathname.split("/").at(-1)!] ?? [];
    return Response.json(new Headers(init?.headers).get("accept")?.includes("vnd.pgrst.object") ? found[0] ?? null : found);
  } } });
  registerTools({ registerTool: (name: string, _meta: unknown, fn: Handler) => { handlers.set(name, fn); } } as never,
    { admin: db, userId: USER, scopes } as never);
  return handlers;
}

describe("agent helpers and contracts", () => {
  it("parses JSON/SSE MCP bodies, hashes deterministic request ids, preserves unknown kcal, and checks intents", () => {
    const msg = { jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: '{"status":"ready"}' }] } };
    expect(toolPayload(parseMcpBody(`event: message\ndata: ${JSON.stringify(msg)}\n\n`))).toEqual({ status: "ready" });
    expect(toolPayload(parseMcpBody(JSON.stringify(msg)))).toEqual({ status: "ready" });
    expect(toolPayload({ error: { message: "nope" } })).toEqual({ error: "nope" });
    expect(requestIdFor("s", "water")).toBe(requestIdFor("s", "water"));
    expect(requestIdFor("s", "water")).not.toBe(requestIdFor("t", "water"));
    expect(requestIdFor("s", "water")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    const at = (n: number) => ({ status: "ready", meals: [], totals: { nutrients: [{ code: "energy_kcal", amount: 0, itemsWithValue: n }] } });
    expect([todaySummary(at(0)).kcal, todaySummary(at(1)).kcal]).toEqual([null, 0]);
    expect(missingIntents(Object.values(INTENT_TOOLS).map((names) => names[0]))).toEqual([]);
    expect(missingIntents([])).toEqual(Object.keys(INTENT_TOOLS));
  });

  it("exposes get_today/log_water and reports JA-001 eaten planned meals", async () => {
    const tools = mcpTools();
    expect([...tools.keys()]).toEqual(expect.arrayContaining(["get_today", "log_water"]));
    expect(eatenSlotsSchema.safeParse({ "meal-2": MARK }).success).toBe(true);
    const answer = await tools.get("get_today")!({ date: DATE });
    expect(answer.isError).toBeFalsy();
    const payload = toolPayload({ result: answer });
    expect(payload).toMatchObject({ date: DATE, zone: "America/Denver",
      meals: [{ slot: "meal-2", source: "planned", name: "Fixture bowl", kcal: 595 }] });
    expect(todaySummary(payload)).toMatchObject({ meals: 1, kcal: 595 });
  });

  it.fails("JA-002 the agent can change meals per day, plan, swap, log and undo", () => {
    const needed = ["change meals per day", "plan a meal", "swap a dish", "log a meal", "undo a log"];
    expect(missingIntents([...mcpTools().keys()]).filter((i) => needed.includes(i))).toEqual([]);
  });
});

describe("domain journey helpers (A5 training, A7 health, A8 community)", () => {
  it("validates payloads, reads body/week figures, checks community foods/leaks, and verifies MCP gaps", () => {
    expect(weekFigures("Exercise\n1 session · 45 min · 1,320 kcal")).toEqual({ sessions: 1, minutes: 45, kcal: 1320 });
    expect(weekFigures("2 sessions ·\n45 min · — kcal")).toEqual({ sessions: 2, minutes: 45, kcal: null });
    expect(weekFigures("No sessions yet")).toBeNull();
    expect(healthIngestBodySchema.safeParse(watchPayload({ vendorId: "v1", start: EATEN_AT, end: "2026-12-12T18:45:00.000Z", kcal: 320 })).success).toBe(true);

    const now = new Date("2026-12-13T06:30:00.000Z");
    expect([zoneDay(0, now), zoneDay(-1, now), zoneDay(-6, now)]).toEqual(["2026-12-12", "2026-12-11", "2026-12-06"]);
    const hp = healthPayload(now);
    expect(healthIngestBodySchema.safeParse(hp).success).toBe(true);
    expect(hp.samples.map((s) => s.type)).toEqual(["step_count", "sleep_asleep"]);
    expect(hp.samples[1].start_time).toBe("2026-12-10T06:00:00.000Z");
    expect(bodyFigures("STEPS\n6,241 steps Sleep & recovery No read yet Last night · Apple Health Asleep 6 h 12 m Readiness — HRV — Resting heart rate — Sleep shapes how the day is read."))
      .toEqual({ sleep: "6 h 12 m", hrv: "—", restingHeartRate: "—", saysLastNight: true, source: "Apple Health", steps: "6,241" });
    expect(bodyFigures("Nothing here yet"))
      .toEqual({ sleep: null, hrv: null, restingHeartRate: null, saysLastNight: false, source: null, steps: null });

    for (const post of [...CREATOR_POSTS, OWN_POST]) for (const item of post.ingredients) {
      expect(FOOD_DB.filter((f) => f.name.toLowerCase() === item.name.toLowerCase()), item.name).toHaveLength(1);
    }
    expect(CREATOR_POSTS.map((p) => p.ingredients.some((i: { name: string }) => i.name.toLowerCase() === AVOIDED))).toEqual([false, true]);
    const who = { email: "jados-a-x@example.test", userId: "11111111-1111-4111-8111-111111111111" };
    const pub = { items: [{ caption: "oats", author: { handle: "a8_creator", publicProfileId: "p" } }], nextCursor: null };
    expect(privateLeaks(pub, who)).toEqual([]);
    expect(privateLeaks({ ...pub, user_id: who.userId }, who)).toEqual(["key user_id", "account id"]);
    expect(privateLeaks({ ...pub, about: who.email, age: PRIVATE.birthDate }, who)).toEqual(["email", "birthDate"]);

    const names = [...mcpTools([...TOKEN_SCOPES]).keys()];
    expect(names).toEqual(expect.arrayContaining(["log_workout", "list_training_sessions", "get_body_data", "get_sleep", "get_dynamic_nutrition"]));
    expect(missingIntents(names, TRAINING_INTENTS)).toEqual(["start a training session", "record or correct a set", "pause, resume or finish a session"]);
    expect(missingIntents(names, HEALTH_INTENTS)).toEqual(Object.keys(HEALTH_INTENTS));
    expect(missingIntents(names, COMMUNITY_INTENTS)).toEqual(Object.keys(COMMUNITY_INTENTS));
  });
});

describe("paired replay library (guards, args, redaction, diff, receipts)", () => {
  const LOCAL = { url: "http://127.0.0.1:54321", serviceKey: "local-service", anonKey: "local-anon" };
  const step = (over: Record<string, unknown> = {}) => ({ case: "A1", path: "human", id: "A1-H1", title: "Sign up", input: "tap",
    expected: "in", actual: "ok", status: "PASS", persisted: null, anchor: DATE, ...over });
  const receipt = (over: Record<string, unknown> = {}) => ({ label: "baseline", date: DATE, seed: "s", commit: "abc",
    origin: "http://localhost:3000", backend: "127.0.0.1:54321", agentPath: "mcp", model: "none", cleanup: "ok",
    steps: [step()], comparisons: [], gaps: [], tools: [], issues: [], ...over });

  it.each(["https://abc.supabase.co", "http://192.168.1.4:54321", "http://127.0.0.1.evil.test",
    "https://127.0.0.1", "http://user:pass@127.0.0.1:54321", "", "not a url"])("refuses non-loopback %s", (u) => {
    expect(() => assertLoopback(u)).toThrow();
  });

  it("checks DB URLs, isolates serverEnv, and validates CLI flags", () => {
    expect(assertLoopback("http://localhost:54321").port).toBe("54321");
    expect(assertLoopbackDb("postgresql://u:p@127.0.0.1:54322/postgres")).toBe("127.0.0.1");
    expect(() => assertLoopbackDb("postgresql://u:p@db.example.test:5432/postgres")).toThrow(/non-local/);
    const env = serverEnv({ PATH: "/bin", SUPABASE_URL: "https://prod.example.test", SUPABASE_SERVICE_ROLE_KEY: "prod",
      OPENROUTER_API_KEY: "paid", TYPESAFE_API_KEY: "paid", SOME_NEW_VENDOR_KEY: "paid", VERCEL_TOKEN: "x" },
      LOCAL, { COACH_ENABLED: "1", OPENAI_API_KEY: "paid" }) as Record<string, string>;
    expect(Object.values(env)).not.toEqual(expect.arrayContaining(["paid"]));
    expect(JSON.stringify(env)).not.toMatch(/prod|VERCEL/);
    expect(env).toMatchObject({ PATH: "/bin", SUPABASE_URL: LOCAL.url, COACH_ENABLED: "1" });
    expect(() => serverEnv({}, { ...LOCAL, url: "https://abc.supabase.co" })).toThrow();
    expect(() => serverEnv({}, LOCAL, { NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" })).toThrow();
    expect(parseArgs(["--baseline", "--runs", "2", "--seed", "x"])).toEqual({ baseline: true, port: 3000, seed: "x", runs: 2 });
    for (const argv of [["--port", "80"], ["--runs", "9"], ["--runs"], ["--prod"]]) expect(() => parseArgs(argv)).toThrow();
  });

  it("redacts, normalizes, diffs, compares runs, builds receipts, and parses ICS", () => {
    expect(redact(`Bearer abc.def smc_${"a".repeat(24)} http://x/?token_hash=zzz postgres://u:p@h/db pass1`, ["pass1"]))
      .not.toMatch(/abc\.def|aaaa|zzz|u:p|pass1/);
    expect(normalize([{ id: "1", updated_at: "x", slot: "meal-2", local_date: "2026-12-14",
      note: "a@example.test 11111111-1111-4111-8111-111111111111" }], { anchor: DATE }))
      .toEqual([{ slot: "meal-2", local_date: "D+2", note: "<email> <uuid>" }]);
    expect([dayOffset("2026-12-31", "2027-01-01"), dayOffset("2026-12-31", "2026-12-31"), dayOffset("2026-12-31", "2026-12-30")])
      .toEqual(["D+1", "D0", "D-1"]);
    expect(diffPaths({ a: [1, 2], b: { c: 1 } }, { a: [1, 3, 4], b: { c: 1 } })).toEqual(["a[1]", "a[2]"]);
    expect(diffPaths({ a: null }, { a: {} })).toEqual(["a"]);
    expect(diffPaths({ a: 1 }, { a: 1 })).toEqual([]);
    expect(digest({ a: 1, b: 2 })).toBe(digest({ b: 2, a: 1 }));
    expect(stableStringify({ b: undefined, a: 1 })).toBe('{"a":1,"b":null}');

    const first = receipt({ steps: [step({ actual: `planned ${DATE}`, persisted: { id: "1", local_date: DATE } })] });
    const later = receipt({ steps: [step({ anchor: "2026-12-13", actual: "planned 2026-12-13", persisted: { id: "2", local_date: "2026-12-13" } })] });
    expect(compareRuns(first, later).agree).toBe(true);
    expect(compareRuns(first, receipt({ steps: [step({ ...later.steps[0], persisted: { local_date: "2026-12-14" } })] })).differences)
      .toEqual(["steps[0].persisted.local_date"]);
    expect(compareRuns(receipt(), receipt({ steps: [step({ status: "FAIL" })] })).agree).toBe(false);
    expect([stepStatus({}), stepStatus({ pass: true }), stepStatus({ pass: true, gap: "x" }), stepStatus({ gap: "x", blocked: "y" })])
      .toEqual(["FAIL", "PASS", "GAP", "BLOCKED"]);
    const r = receipt({ steps: [step(), step({ path: "agent", id: "A1-G1", status: "GAP", actual: "a | b" })], gaps: ["no swap tool"] });
    expect(summarize(r.steps)["A1/agent"]).toEqual({ PASS: 0, FAIL: 0, GAP: 1, BLOCKED: 0 });
    const md = markdownReceipt(r);
    expect(md).toContain("a \\| b"); expect(md).toContain("no swap tool"); expect(md).toContain(jsonReceipt(r).digest);
    expect(icsFacts(["BEGIN:VEVENT", "UID:meal-1", " @x", "DTSTART:20260101T080000", "BEGIN:VALARM", "END:VALARM", "END:VEVENT"].join("\r\n")))
      .toEqual({ events: 1, alarms: 1, uids: ["meal-1@x"], starts: ["20260101T080000"], zones: [] });
  });
});
