/** W035: coach turn budget counts turns atomically, fails closed, skips replays, links coach-openrouter. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { CoachRateLimited, reserveTurn, TURNS_PER_DAY, TURNS_PER_HOUR } from "@/lib/server/coach";
import { memoryRateLimitStore, resetRateLimits, setRateLimitStore, type RateLimitStore } from "@/lib/server/ratelimit";
import {
  emptyPorts, finalStep, makeDb, modelSteps, msgWrites, noClassify, replayTables, toolStep, uid, type Row,
} from "./_w4c3_turn_harness";

vi.mock("@/lib/ai/lanes", async (orig) => {
  const actual = await orig<typeof import("@/lib/ai/lanes")>();
  return { ...actual, OPENROUTER_PINS: { ...actual.OPENROUTER_PINS, coachFallback: "openai/gpt-5-mini" } };
});

const REQ = { threadId: null, messageId: uid("350"), text: "what should I eat",
  now: "2026-09-16T15:00:00.000Z", tz: "America/Denver" };
const HOUR_KEY = "coach:turn:hour:user:u1", DAY_KEY = "coach:turn:day:user:u1";
const ports = emptyPorts({ dayTotals: async () => ({ local_date: "2026-09-16", nutrients: [] }),
  activeTargets: async () => ({ kcal_train: 2200 }), latestEstimate: async () => ({ status: "burn_in" }) });
const recordingStore = (): RateLimitStore & { keys: string[] } => {
  const inner = memoryRateLimitStore(), keys: string[] = [];
  return { keys, hit: (k, l, w) => { keys.push(k); return inner.hit(k, l, w); } };
};
const spendHour = async (u = "u1") => { for (let i = 0; i < TURNS_PER_HOUR; i += 1) await reserveTurn(u); };
const budgetTurn = (generate: unknown, over: { req?: Row; deps?: Row; tables?: Record<string, Row[]>;
  adminTables?: Record<string, Row[]> } = {}) => {
  const s = makeDb(over.tables, { spend: true }), a = over.adminTables ? makeDb(over.adminTables, { spend: true }) : s;
  return runTurn(s.client, a.client, "u1", { ...REQ, ...over.req }, {
    generate: generate as never, ports, classifyIntent: noClassify(), newId: () => "id-1", ...over.deps,
  }).then((res) => ({ res, writes: a.writes }));
};

describe("reserveTurn (W035)", () => {
  let store: ReturnType<typeof recordingStore>;
  beforeEach(() => { store = recordingStore(); setRateLimitStore(store); });
  afterEach(() => { setRateLimitStore(null); vi.useRealTimers(); });
  it("enforces hourly (10), daily (60), per-user isolation, and fail-closed 503", async () => {
    await spendHour();
    const err = await reserveTurn("u1").catch((e: unknown) => e) as CoachRateLimited;
    expect([err instanceof CoachRateLimited, err.status, err.retryAfterSeconds > 0,
      store.keys.filter((k) => k === DAY_KEY).length]).toEqual([true, 429, true, TURNS_PER_HOUR]);
    await expect(reserveTurn("u2")).resolves.toBeUndefined();
    resetRateLimits(); store = recordingStore(); setRateLimitStore(store);
    vi.useFakeTimers(); vi.setSystemTime(Date.parse("2026-10-11T00:00:00.000Z"));
    for (let h = 0; h < TURNS_PER_DAY / TURNS_PER_HOUR; h += 1) { await spendHour(); vi.advanceTimersByTime(3_600_000); }
    expect([await reserveTurn("u1").catch((e: unknown) => e) instanceof CoachRateLimited, store.keys.at(-1)])
      .toEqual([true, DAY_KEY]);
    setRateLimitStore({ hit: async () => { throw new Error("db down"); } });
    await expect(reserveTurn("u1")).rejects.toMatchObject({ status: 503, code: "rate_limit_unavailable" });
  });
});

describe("a coach turn spends exactly one slot (W035)", () => {
  let store: ReturnType<typeof recordingStore>;
  beforeEach(() => { store = recordingStore(); setRateLimitStore(store); vi.stubEnv("COACH_ENABLED", "1"); });
  afterEach(() => { setRateLimitStore(null); vi.unstubAllEnvs(); });
  it("counts a tool step, a second tool step and the final step as one turn", async () => {
    const generate = modelSteps(toolStep("get_day", { date: "2026-09-16" }),
      toolStep("get_day", { date: "2026-09-15" }), finalStep("Eat rice."));
    await budgetTurn(generate);
    expect([generate.mock.calls.length, store.keys]).toEqual([3, [HOUR_KEY, DAY_KEY]]);
  });
  it("counts an OpenRouter-served turn and links its coach-openrouter ai_calls row", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-openrouter-key"); vi.stubEnv("OPENROUTER_ATTESTED", "1");
    const generate = vi.fn(async () => { throw new Error("429 RESOURCE_EXHAUSTED: You exceeded your current quota"); });
    const adminTables: Record<string, Row[]> = { ai_calls: [
      { id: "call-gemini-old", user_id: "u1", status: "ok", purpose: "coach", created_at: "2026-09-16T14:00:00.000Z" },
      { id: "call-openrouter", user_id: "u1", status: "ok", purpose: "coach-openrouter",
        created_at: "2026-09-16T15:00:01.000Z" },
      { id: "call-other", user_id: "u1", status: "ok", purpose: "weeklyReview", created_at: "2026-09-16T15:00:02.000Z" },
    ] };
    const { res, writes } = await budgetTurn(generate, { adminTables, deps: {
      generateOpenRouter: vi.fn(async () => finalStep("OpenRouter answered.")) as never, newId: () => uid("3b1") } });
    expect(res.model).toMatchObject({ provider: "openrouter" });
    expect([store.keys, msgWrites(writes).find((w) => w.row.role === "assistant")?.row.ai_call_id])
      .toEqual([[HOUR_KEY, DAY_KEY], "call-openrouter"]);
  });
  it("refuses the eleventh turn before any model call or write, and spends no slot on 404 or replay", async () => {
    await spendHour();
    const g1 = vi.fn(), d = makeDb({}, { spend: true });
    expect(await runTurn(d.client, d.client, "u1", REQ,
      { generate: g1 as never, ports, classifyIntent: noClassify(), newId: () => "id-1" }).catch((e) => e))
      .toBeInstanceOf(CoachRateLimited);
    expect([g1.mock.calls.length, msgWrites(d.writes)]).toEqual([0, []]);
    const spent = store.keys.length, g2 = vi.fn();
    const { res } = await budgetTurn(g2, { tables: replayTables("thread-1", REQ.messageId, REQ.text, "Eat rice."),
      deps: { classifyIntent: undefined } });
    expect([res.threadId, g2.mock.calls.length, store.keys.length]).toEqual(["thread-1", 0, spent]);
    store.keys.length = 0;
    expect(await budgetTurn(vi.fn(), { req: { threadId: uid("3ff") } }).catch((e) => e))
      .toMatchObject({ status: 404 });
    expect(store.keys).toEqual([]);
  });
});
