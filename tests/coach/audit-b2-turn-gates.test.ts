/** 2026-10-03 audit (b1/b2) and W018/W088: skip/scope/recipe gates and service-role coach writes. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import type { CoachScope } from "@/lib/coach/types";
import { startPersistedCoachSanity } from "@/lib/server/coach-sanity";
import { persist, storedTurn, type MessageRow } from "@/lib/server/coach-threads";
import { fastPathAction } from "@/lib/server/coach-turn/fast-path-copy";
import { RECIPE_WIDGET_NO_WRITE } from "@/lib/server/coach-turn/final-step";
import { claimsSkip, confirmsSkip, gateSkips, isExplicitYes, offeredSkip, SKIP_NOT_CONFIRMED }
  from "@/lib/server/coach-turn/skip-gate";
import { emptyCoachPorts, makeFakeDb, runFakeTurn } from "./_w4c1_db";

const ports = { ...emptyCoachPorts, dayTotals: async () => ({ local_date: "2026-09-20", nutrients: [] }),
  skipPreview: async () => ({ ok: true, freedKcal: 520 }) };
const skip = (slot = "meal-5") => ({ kind: "skip_slot", date: "2026-09-19", slot });
const THREAD = "3f1b1a2c-0000-4000-8000-0000000002a0";
const OFFER = "Want me to skip Meal 5? Its ~520 kcal would move into Meal 4.";
const water = { kind: "log_water", numericArgs: [480] };
const shiftIntent = { intent: "shift_schedule", confidence: 0.97,
  args: { minutes: 30, direction: "later", scope: "remaining" }, argConfidence: {}, raw: {} };
const msg = (role: "user" | "assistant", id: string, seq: number, user = "u1"): MessageRow => ({
  id, thread_id: THREAD, user_id: user, role, content: role, seq, tool_calls: [],
  policy_checks: [], deflected: false, model_id: null, ai_call_id: null,
});

describe("skip gate & service-role coach writes", () => {
  const action = (slot: string) => ({ ...skip(slot), actionId: "a1", flagged: [] }) as unknown as CoachAction;

  it("classifies yes, retractions, claims, offers, confirmations, and fast-path skips", () => {
    for (const t of ["yes", "Yes please", "ok", "sure, do it", "Skip and rebalance", "skip it"]) expect(isExplicitYes(t)).toBe(true);
    for (const t of ["no", "Leave my plan", "maybe later", "yes, leave my plan", "what would it do?",
      "I'll skip dinner tonight probably", "yeah no", "yes but wait", "Please log a chicken salad", "ok, not now"]) {
      expect(isExplicitYes(t)).toBe(false);
    }
    for (const [text, slot, ok] of [
      [OFFER, "meal-5", true], [OFFER, "meal-4", false], ["Meal 5 looks good.", "meal-5", false], [null, "meal-5", false],
      ["Don't skip Meal 2. It carries your protein.", "meal-2", false], ["I would not skip Meal 2 today?", "meal-2", false],
      ["Skipping Meal 2 will leave you short. Want a snack?", "meal-2", false],
      ["Skip Meal 5 and move its ~520 kcal into Meal 4? Meal 4 becomes ~900 kcal.", "meal-5", true],
      ["I can skip Meal 5 and move its kcal into Meal 4. Want that?", "meal-5", true],
      ["If you're not hungry, want me to skip Meal 5?", "meal-5", true],
      ["I can skip Meal 5 and move its kcal into Meal 4.", "meal-5", false],
      ["Skipping Meal 2 will leave you short?", "meal-2", false], ["Skip Meal 2. Want a snack?", "meal-2", false],
      ["Skipping Meal 2 will leave you short? Want a snack?", "meal-2", false],
      ["Skip Meal 2 and move its kcal into Meal 3?", "meal-2", true],
    ] as const) expect(offeredSkip(text, slot)).toBe(ok);
    const dinner = "Want me to skip dinner (Meal 5)? Its ~520 kcal would move into Meal 4.";
    for (const [text, offer, ok] of [
      ["Yes please", OFFER, true], ["Skip and rebalance, and log 2 gummy worms", OFFER, true], ["yes, no problem", OFFER, true],
      ["yes skip meal 2", OFFER, false], ["skip lunch instead", OFFER, false], ["yes, skip dinner", dinner, true],
      ["yes, skip lunch", dinner, false], ["yes, skip lunch", OFFER, false], ["yeah, skip breakfast", OFFER, false], ["yes", OFFER, true],
    ] as const) expect(confirmsSkip(text, "meal-5", offer)).toBe(ok);
    const base = { actions: [action("meal-5")], userText: "yes", lastCoachMessage: OFFER, previewedThisTurn: false };
    expect(gateSkips(base)).toEqual({ actions: base.actions, dropped: false });
    for (const bad of [{ previewedThisTurn: true }, { lastCoachMessage: null }, { userText: "hmm, not sure" },
      { actions: [action("meal-2")] }, { actions: [action("meal-2")], userText: "Yes.", lastCoachMessage: "Don't skip Meal 2." }]) {
      expect(gateSkips({ ...base, ...bad }).dropped).toBe(true);
    }
    expect([claimsSkip("Skipped Meal 5 and logged 2 gummy worms."), claimsSkip("Meal 5 has been skipped."),
      claimsSkip("Want me to skip Meal 5?")]).toEqual([true, true, false]);
    expect(fastPathAction({ intent: "skip_slot", confidence: 1, args: { date: "2026-09-19", slot: "meal-5" },
      argConfidence: {}, raw: {} } as never, "2026-09-19")).toBeNull();
  });

  it("routes persist, storedTurn, and sanity write-backs through the service role (W018/W088)", async () => {
    const user = makeFakeDb(); const calls: string[] = [];
    const admin = makeFakeDb({ rpc: async (fn) => { calls.push(String(fn)); return { data: [{ id: "q", seq: 1 }, { id: "a", seq: 2 }],
      error: null }; } });
    await persist(user.client, THREAD, [msg("user", "q", 1), msg("assistant", "a", 2)], null, undefined, "chat", admin.client);
    expect([calls, user.writes]).toEqual([["coach_save_turn"], []]);
    for (const rows of [[msg("assistant", "a", 2)], [msg("assistant", "a", 2), msg("user", "q", 1)],
      [msg("user", "q", 1, "u2"), msg("assistant", "a", 2)]]) {
      const [u, a] = [makeFakeDb(), makeFakeDb()];
      await expect(persist(u.client, THREAD, rows, null, undefined, "chat", a.client)).rejects.toMatchObject({ status: 500 });
      expect([...u.writes, ...a.writes]).toEqual([]);
    }
    const old = new Date(Date.now() - 10 * 60_000).toISOString();
    const session = makeFakeDb({ tables: { coach_messages: [
      { id: "q", thread_id: THREAD, user_id: "u1", role: "user", content: "hi", seq: 1, created_at: old }] } });
    const adminIns = makeFakeDb({ tables: { coach_messages: [] } });
    const replay = await storedTurn(session.client, adminIns.client, "u1", "q", { provider: "gemini", modelId: "" });
    expect(replay?.messages.at(-1)).toMatchObject({ role: "assistant", seq: 2 });
    expect([session.writes, adminIns.writes.map((w) => w.table), adminIns.tables.coach_messages.length])
      .toEqual([[], ["coach_messages"], 1]);
    const adminPatch = makeFakeDb({ tables: { coach_messages: [] } });
    await startPersistedCoachSanity(adminPatch.client, "u1", "a", {
      actions: [{ kind: "log_meal", items: [{ sanity: { status: "pending", warnings: [] } }] }],
    }, AbortSignal.timeout(1_000), { check: async () => ({ status: "ok", warnings: [] }) as never,
      schedule: (t) => { void t(); } }).settled;
    expect([adminPatch.writes.map((w) => w.table), adminPatch.tables.coach_messages.length]).toEqual([["coach_messages"], 0]);
  });
});

describe("a model turn's actions at the gates", () => {
  beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); });
  afterEach(() => vi.unstubAllEnvs());
  const turn = (text: string, final: Record<string, unknown>, opts: {
    surface?: "recipes"; history?: boolean; preview?: boolean; id: string; intent?: unknown; scope?: CoachScope;
  }) => {
    const uid = `u-${opts.id}`;
    const db = makeFakeDb({ tables: opts.history ? {
      coach_threads: [{ id: THREAD, user_id: uid, kind: "chat", summary: null }],
      coach_messages: [{ thread_id: THREAD, role: "user", content: "Office tonight, I'll just crash.", seq: 1, tool_calls: null },
        { thread_id: THREAD, role: "assistant", content: OFFER, seq: 2, tool_calls: null }],
    } : {} });
    const generate = vi.fn();
    if (opts.preview) {
      generate.mockResolvedValueOnce({ kind: "tool", calls: [{ name: "preview_skip", args: { date: "2026-09-19", slot: "meal-5" } }] });
    }
    generate.mockResolvedValue(final);
    return runFakeTurn(db.client, uid, {
      threadId: opts.history ? THREAD : null, messageId: `3f1b1a2c-0000-4000-8000-0000000002${opts.id}`,
      text, now: "2026-09-19T10:00:00-06:00", tz: "America/Denver",
      ...(opts.surface ? { surface: opts.surface } : {}), ...(opts.scope ? { scope: opts.scope } : {}),
    }, { classifyIntent: vi.fn().mockResolvedValue(opts.intent ?? null) as never, generate: generate as never,
      ports, now: () => 0, newId: () => `3f1b1a2c-0000-4000-8000-0000000003${opts.id}` });
  };
  const fin = (text: string, actions: unknown[]) => ({ kind: "final", text, actions });
  const foods = { kind: "page", page: "foods" } as CoachScope;

  it("enforces recipe, chat, skip, and scope gates across turns and fast paths", async () => {
    const cases: [string, ReturnType<typeof fin>, Parameters<typeof turn>[2], unknown[], string | null][] = [
      ["log 2 cups of water", fin("About 1 slice fits.", [water]), { surface: "recipes", id: "11" }, [], null],
      ["log 2 cups of water", fin("Logged 2 cups (16 oz) of water.", [water]), { id: "12" }, [{ kind: "log_water", ml: 480 }], null],
      ["I'll be at the office tonight, skip dinner", fin("Skipped Meal 5.", [skip()]), { preview: true, id: "13" }, [],
        SKIP_NOT_CONFIRMED],
      ["yes", fin("Skipped Meal 5.", [skip()]), { id: "14" }, [], null],
      ["log this dinner", fin("I've logged that dinner. Want another?", [water]), { surface: "recipes", id: "16" }, [],
        RECIPE_WIDGET_NO_WRITE],
      ["how much fits?", fin("About 1 slice fits.", []), { surface: "recipes", id: "17" }, [], "About 1 slice fits."],
      ["log 2 cups of water", fin("Logged 2 cups (16 oz) of water.", [water]), { id: "31", scope: foods }, [{ kind: "log_water", ml: 480 }], null],
      ["log 2 cups of water", fin("Logged 2 cups of water.", [water]),
        { id: "35", scope: { kind: "component", slotId: "meal-2", date: "2026-09-19" } }, [], "from this meal card I can only change this meal on this day"],
      ["log 2 cups of water", fin("Logged 2 cups (16 oz) of water.", [water]),
        { id: "32", scope: { kind: "page", page: "body", date: "2026-09-19" } }, [{ kind: "log_water", ml: 480 }], null],
      ["log 2 cups of water", fin("Ask the main coach.", [water]),
        { id: "33", scope: { kind: "component", slotId: "meal-2", date: "2026-09-19" } }, [], null],
      ["Skip and rebalance", fin("Skipped Meal 5.", [skip()]), { history: true, id: "15" },
        [{ kind: "skip_slot", slot: "meal-5", date: "2026-09-19" }], null],
    ];
    for (const [text, final, opts, actions, reply] of cases) {
      const res = await turn(text, final, opts);
      expect(res.actions).toMatchObject(actions);
      const content = res.messages.at(-1)?.content ?? "";
      if (reply) expect(content).toContain(reply);
      if (opts.id === "35") expect(content).not.toMatch(/amounts once more/);
      if (opts.id === "16") expect(content).toBe(RECIPE_WIDGET_NO_WRITE);
    }
    const fFast = await turn("move my meals 30 minutes later", fin("Not reached.", []), { id: "34", intent: shiftIntent, scope: foods });
    expect([fFast.fastPath, fFast.actions]).toMatchObject([true, [{ kind: "shift_schedule" }]]);
    const cardFast = await turn("move my meals 30 minutes later", fin("That belongs in the main coach.", []),
      { id: "36", intent: shiftIntent, scope: { kind: "component", slotId: "meal-2", date: "2026-09-19" } });
    expect([cardFast.fastPath, cardFast.actions]).toEqual([undefined, []]);
    const rFast = await turn("move my meals 30 minutes later", fin("Here is a recipe.", []),
      { surface: "recipes", id: "18", intent: shiftIntent });
    expect(rFast.actions).toEqual([]); expect(rFast.fastPath).toBeFalsy();
    const mixed = await turn("yeah no", fin("Skipped Meal 5 and logged 2 cups. Anything else?", [skip(), water]),
      { history: true, id: "19" });
    expect(mixed.actions).toMatchObject([{ kind: "log_water" }]);
    expect(mixed.messages.at(-1)?.content ?? "").toContain(SKIP_NOT_CONFIRMED);
    expect(mixed.messages.at(-1)?.content ?? "").not.toContain("Skipped Meal 5");
  });
});
