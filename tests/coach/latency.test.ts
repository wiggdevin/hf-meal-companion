// Coach turn latency, deadlines, and round-trip counts (2026-09-23 r1–r3).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachActionInput } from "@/lib/coach/actions";
import { groundActions } from "@/lib/coach/ground";
import { PER_CALL_TIMEOUT_MS, TURN_LIMITS, TURN_REPLY_DEADLINE_MS } from "@/lib/coach/turn";
import { DEADLINES } from "@/lib/fetch-with-deadline";
import { defaultPorts } from "@/lib/server/coach-ports";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { emptyPorts, fakeDb, noClassify } from "./_w4c2_db";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const REF = (s: string) => `3f1b1a2c-0000-4000-8000-0000000000${s}`;
const REQ = { threadId: null, messageId: REF("11"), text: "" };
const DELAY: Record<string, number> = { oats: 300, eggs: 200, rice: 100 };
const ports = emptyPorts({
  dayTotals: async () => ({ local_date: "2026-09-23", nutrients: [] }),
  activeTargets: async () => ({ kcal_train: 2200, protein_g: 135 }),
  searchFoods: async (_u: string, q: string) => {
    await sleep(DELAY[q] ?? 0);
    return [{ foodRefId: null, name: `${q}-hit`, brand: null, kcalPer100g: 100, prefStatus: null }];
  },
});
const slowPorts = { ...ports, searchFoods: async () => { await sleep(400); return []; } };
const kaleIntent = () => vi.fn(async () => ({ intent: "add_to_eats", confidence: 0.99, args: { name: "kale" }, argConfidence: {} }));
const slowDb = (delayMs: number, tables: Record<string, Record<string, unknown>[]> = {}, rpcs: Record<string, unknown> = {}) =>
  fakeDb({ delayMs, tables, rpc: async (name) => ({ data: rpcs[name] ?? null, error: null }) }).client;
const stallDb = (stall: string[], writes: { table: string; op: string; row: unknown }[] = []) => {
  const never = new Promise<never>(() => {});
  const from = (table: string) => {
    const ans = <T,>(v: T) => (stall.includes(table) ? never : Promise.resolve(v));
    const c: Record<string, unknown> = {
      select: () => c, eq: () => c, in: () => c, is: () => c, gte: () => c, order: () => c, limit: () => c, delete: () => c,
      insert: (row: unknown) => { writes.push({ table, op: "insert", row }); return c; },
      update: (row: unknown) => { writes.push({ table, op: "update", row }); return c; },
      maybeSingle: () => ans({ data: null, error: null }), single: () => ans({ data: null, error: null }),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => ans({ data: [], error: null }).then(res, rej),
    };
    return c;
  };
  return { from, rpc: async () => ({ data: null, error: null }) } as never;
};
const rt = (text: string, generate: unknown, deps: Record<string, unknown> = {}, dbs = [fakeDb().client, fakeDb().client]) =>
  runTurn(dbs[0], dbs[1], "u1", { ...REQ, text }, {
    generate: generate as never, ports, now: () => 0, newId: () => "id-1", classifyIntent: noClassify(), ...deps });

beforeEach(() => vi.stubEnv("COACH_ENABLED", "1"));
afterEach(() => vi.unstubAllEnvs());

describe("coach turn latency & deadlines", () => {
  it("runs tool batches concurrently in call order and enforces wall/reply budgets", async () => {
    const calls = ["oats", "eggs", "rice"].map((query) => ({ name: "search_foods", args: { query } }));
    const g1 = vi.fn().mockResolvedValueOnce({ kind: "tool", calls })
      .mockResolvedValueOnce({ kind: "final", text: "Oats, eggs and rice all fit." });
    const started: string[] = []; const release = new Map<string, () => void>();
    const controlled = { ...ports, searchFoods: async (_u: string, q: string) => new Promise<never>((res) => {
      started.push(q);
      release.set(q, () => res([{ foodRefId: null, name: `${q}-hit`, brand: null, kcalPer100g: 100, prefStatus: null }] as never));
    }) };
    const t1 = rt("breakfast ideas", g1, { ports: controlled });
    await vi.waitFor(() => expect(started).toEqual(["oats", "eggs", "rice"]));
    release.get("rice")!(); release.get("eggs")!(); release.get("oats")!();
    expect((await t1).messages.at(-1)!.content).toContain("Oats");
    const prompt = g1.mock.calls[1][0].payload.parts[0].text as string;
    expect(prompt.indexOf("oats-hit")).toBeGreaterThan(-1);
    expect(prompt.indexOf("oats-hit")).toBeLessThan(prompt.indexOf("eggs-hit"));
    expect(prompt.indexOf("eggs-hit")).toBeLessThan(prompt.indexOf("rice-hit"));

    const g2 = vi.fn();
    const slowIntent = vi.fn(async () => { await sleep(80); return null; });
    expect((await rt("what should I eat", g2, { classifyIntent: slowIntent, wallClockMs: 50 })).messages.at(-1)!.content)
      .toContain("took too long");
    expect(g2).not.toHaveBeenCalled();

    const g3 = vi.fn().mockResolvedValueOnce({ kind: "tool", calls: [{ name: "search_foods", args: { query: "oats" } }] })
      .mockResolvedValueOnce({ kind: "final", text: "too late to be read" });
    expect((await rt("breakfast ideas", g3, { wallClockMs: 100 })).messages.at(-1)!.content).toContain("took too long");
    expect(g3).toHaveBeenCalledTimes(1);
  });

  it("abandons slow tool batches, grounding, fast-path grounding, and clears cards/memory on timeout", async () => {
    const budget = { ports: slowPorts, wallClockMs: 100, replyDeadlineMs: 150 };
    let t0 = Date.now();
    const g1 = vi.fn().mockResolvedValueOnce({ kind: "tool", calls: [{ name: "search_foods", args: { query: "slow" } }] })
      .mockResolvedValueOnce({ kind: "final", text: "never read" });
    expect((await rt("breakfast ideas", g1, budget)).messages.at(-1)!.content).toContain("took too long");
    expect(Date.now() - t0).toBeLessThan(300); expect(g1).toHaveBeenCalledTimes(1);

    t0 = Date.now();
    const g2 = vi.fn().mockResolvedValueOnce({ kind: "final", text: "Adding kale.",
      suggestions: [{ name: "kale", foodRefId: null, grams: 50 }], actions: [{ kind: "add_to_eats", name: "kale" }] });
    const r2 = await rt("add kale to my eats", g2, budget);
    expect(Date.now() - t0).toBeLessThan(300);
    expect([r2.actions, r2.suggestions, r2.composed ?? [], r2.draft]).toEqual([[], [], [], null]);
    expect(r2.messages.at(-1)!.content).toContain("ran out of time");

    const g3 = vi.fn();
    await expect(rt("add kale to my eats", g3,
      { ports: slowPorts, classifyIntent: kaleIntent(), wallClockMs: 10_000, replyDeadlineMs: 50 }))
      .rejects.toMatchObject({ code: "coach_unavailable" });
    expect(g3).not.toHaveBeenCalled();

    t0 = Date.now();
    const r4 = await rt("add kale to my eats", g3, { ...budget, classifyIntent: kaleIntent() });
    expect(Date.now() - t0).toBeLessThan(300); expect(g3).not.toHaveBeenCalled();
    expect(r4.actions).toEqual([]); expect(r4.messages.at(-1)!.content).toContain("took too long");

    const writes: { table: string; op: string; row: unknown }[] = [];
    await rt("add kale", vi.fn().mockResolvedValueOnce({ kind: "final", text: "Adding kale.",
      memory: ["liked_food|kale"], actions: [{ kind: "add_to_eats", name: "kale" }] }), budget, [stallDb([], writes), stallDb([], writes)]);
    const patches = writes.filter((w) => w.table === "coach_threads" && w.op === "update");
    expect(patches.length).toBeGreaterThan(0);
    for (const p of patches) expect(p.row).not.toHaveProperty("summary");

    t0 = Date.now();
    await expect(rt("hi", vi.fn(), { wallClockMs: 100, replyDeadlineMs: 150 }, [stallDb(["coach_messages"]), stallDb([])]))
      .rejects.toMatchObject({ status: 503 });
    expect(Date.now() - t0).toBeLessThan(300);

    t0 = Date.now();
    const waterIntent = vi.fn(async () => ({ intent: "log_water", confidence: 0.99, args: { ml: 500 }, argConfidence: {} }));
    const rFast = await rt("log 500 ml water", vi.fn(), { classifyIntent: waterIntent, wallClockMs: 100, replyDeadlineMs: 150 },
      [stallDb([]), stallDb(["coach_intent_events"])]);
    expect(Date.now() - t0).toBeLessThan(300); expect(rFast.fastPath).toBe(true);
    expect(TURN_LIMITS.wallClockMs).toBeLessThanOrEqual(DEADLINES.coach - 8_000);
    expect(TURN_REPLY_DEADLINE_MS).toBeGreaterThan(TURN_LIMITS.wallClockMs);
    expect(TURN_REPLY_DEADLINE_MS).toBeLessThanOrEqual(DEADLINES.coach - 3_000);
    expect(PER_CALL_TIMEOUT_MS).toBeLessThan(TURN_LIMITS.wallClockMs);
  });
});

describe("latency hops (round 2)", () => {
  const hitRow = (id: number) => ({ catalog_food_id: id, revision_id: id * 10, description: `Food ${id}`, brand: null,
    source: "fdc_foundation", quality_class: "A", quality_flags: [], prep_state: null, score: 0.9 - id / 100,
    pref_status: null, category: null, policy_categories: [] });
  it("runs search_foods in exactly 4 hops and aborts before minting refs", async () => {
    vi.useFakeTimers();
    try {
      const D = 60;
      const db = slowDb(D, { catalog_versions: [{ version_label: "fdc-2026-04" }], catalog_food_revisions: [{
        id: 10, catalog_food_id: 1, description: "Food 1", brand: null, category: null, policy_categories: [],
        prep_state: null, quality_class: "A", quality_flags: [], catalog_foods: { source: "fdc_foundation" },
        catalog_food_nutrients: [], catalog_portions: [], catalog_ingredients: [] }] },
      { catalog_search: [1, 2, 3].map(hitRow), get_or_create_food_ref: REF("21") });
      const t0 = Date.now();
      const p = defaultPorts(db, db, () => "id-1", { tz: "UTC", date: "2026-09-23" }).searchFoods("u1", "chicken breast", 3);
      await vi.runAllTimersAsync();
      expect(await p).toHaveLength(3); expect(Date.now() - t0).toBe(4 * D);
    } finally { vi.useRealTimers(); }

    const rpcs: string[] = [];
    const inner = slowDb(0, { catalog_versions: [{ version_label: "v" }] }, { catalog_search: [hitRow(1)] }) as
      unknown as { from: unknown; rpc: (n: string) => Promise<unknown> };
    const ctrl = new AbortController(); ctrl.abort();
    await expect(defaultPorts({ ...inner, rpc: (n: string) => { rpcs.push(n); return inner.rpc(n); } } as never, inner as never,
      () => "id-1", { tz: "UTC", date: "2026-09-23" }, { signal: ctrl.signal }).searchFoods("u1", "chicken", 3)).rejects.toThrow();
    expect(rpcs).not.toContain("get_or_create_food_ref");
  });

  it("grounds independent actions concurrently and waits for all failures before reporting the first", async () => {
    let n = 0; const t0 = Date.now();
    const res = await groundActions("u1", [{ kind: "add_to_eats", name: "kale" }, { kind: "add_to_avoid", name: "oats" },
      { kind: "add_to_eats", name: "rice" }], TEST_PROFILE, { newActionId: () => `action-${++n}`,
      searchFoods: vi.fn(async (_u: string, q: string) => {
        await sleep(100);
        return [{ foodRefId: REF(q === "kale" ? "31" : q === "oats" ? "32" : "33"), name: `${q}, raw`, brand: null,
          catalogFoodRevisionId: 7, kcalPer100g: 30, proteinPer100g: 1, carbsPer100g: 5, fatPer100g: 0.2, prefStatus: null }];
      }) });
    expect(Date.now() - t0).toBeLessThan(200);
    expect(res.actions.map((a) => [a.kind, (a as { name: string }).name, a.actionId])).toEqual([
      ["add_to_eats", "kale, raw", "action-1"], ["add_to_avoid", "oats, raw", "action-2"], ["add_to_eats", "rice, raw", "action-3"]]);

    const failSearch = (settled: string[], slowName: string, slowMs: number, fastMs: number) =>
      vi.fn(async (_u: string, q: string) => {
        await sleep(q === slowName ? slowMs : fastMs); settled.push(q); throw new Error(q);
      });
    const s1: string[] = [];
    await expect(groundActions("u1", [{ kind: "add_to_eats", name: "first" }, { kind: "add_to_eats", name: "second" }],
      TEST_PROFILE, { newActionId: () => "a", searchFoods: failSearch(s1, "first", 100, 10) })).rejects.toThrow("first");
    expect(s1.sort()).toEqual(["first", "second"]);

    const s2: string[] = [];
    const meal: CoachActionInput[] = [{ kind: "log_meal", date: "2026-09-23", slot: "meal_1", title: "Lunch",
      items: [{ name: "slow", grams: 100 }, { name: "fast", grams: 100 }] } as never];
    await expect(groundActions("u1", meal, TEST_PROFILE, { newActionId: () => "a", searchFoods: failSearch(s2, "slow", 80, 5) }))
      .rejects.toThrow("slow");
    expect(s2.sort()).toEqual(["fast", "slow"]);
  });

  it("skips day context on fast path and reaches first model call in <6 hops", async () => {
    const seen: string[] = [];
    const profile = [{ rev: 1, conditions: [], notes: null, avoid_allergens: [], avoid_food_ref_ids: [],
      banned_categories: [], custom_rules: [] }];
    const inner = slowDb(0, { constraint_profiles: profile }) as unknown as { from: (t: string) => unknown; rpc: unknown };
    const tracked = { ...inner, from: (t: string) => { seen.push(t); return inner.from(t); } } as never;
    const fast = await runTurn(tracked, tracked, "u1", { threadId: null, messageId: REF("ac"), text: "log 500 ml water" },
      { generate: vi.fn() as never, now: () => Date.now(), newId: () => REF("ad"),
        classifyIntent: vi.fn(async () => ({ intent: "log_water", confidence: 0.99, args: { ml: 500 }, argConfidence: {} })) as never });
    await sleep(20); expect(fast.fastPath).toBe(true);
    expect(seen).not.toContain("recipes"); expect(seen).not.toContain("user_food_prefs");

    const D = 40; const threadId = REF("aa");
    const db = slowDb(D, { coach_threads: [{ id: threadId, user_id: "u1", kind: "chat", summary: null }], constraint_profiles: profile });
    let firstModelAt = 0; const t0 = Date.now();
    const gen = vi.fn(async () => { firstModelAt ||= Date.now(); return { kind: "final", text: "Hello." }; });
    await runTurn(db, db, "u1", { threadId, messageId: REF("ab"), text: "hi" },
      { generate: gen as never, now: () => Date.now(), newId: () => "id-1",
        classifyIntent: vi.fn(async () => { await sleep(D); return null; }) as never });
    expect(gen).toHaveBeenCalled(); expect((firstModelAt - t0) / D).toBeLessThan(6);
  });
});
