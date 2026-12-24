import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { snackTarget } from "@/lib/coach/compose";
import { toMessageView } from "@/lib/coach/message-view";
import { buildToolSpec } from "@/lib/coach/prompt";
import { COACH_REGISTRY, lookupTool, REGISTRY, TOOL_NAMES } from "@/lib/coach/registry";
import { actionsInScope, allowedKinds, scopeDate, scopeGuidance, scopeSlot } from "@/lib/coach/scope";
import { coachConfirmRequest, type TasteChipsProposal } from "@/lib/coach/taste-chips-card";
import { coachTurnRequestSchema, SLOT_IDS, threadKindFor, type CoachScope, type CoachTurnResponse } from "@/lib/coach/types";
import { tasteConfirmRequestSchema } from "@/lib/profile/taste-confirm";
import { performUndo, toUndoView, type UndoRow } from "@/lib/server/coach-undo";
import { hasUnloggedMeal } from "@/lib/server/coach-unlogged-meal";
import { planSlotOf } from "@/lib/server/coach-turn/plan-slot";
import { accountClock } from "@/lib/server/day-context";
import { queryChain } from "./_w4c3_streak_harness";

const ALLOWED_SCHEMA_KEYS = new Set([
  "type", "properties", "required", "additionalProperties", "items", "enum", "const", "description",
  "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength",
  "minItems", "maxItems", "format", "pattern", "anyOf", "oneOf", "default",
]);
const FORBIDDEN_FIELDS = ["user", "user_id", "userid", "account", "accountid", "owner",
  "url", "uri", "href", "endpoint", "webhook", "callback", "destination", "email"];

function schemaKeys(node: unknown, propsOnly: boolean, out: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((n) => schemaKeys(n, propsOnly, out));
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (k === "properties" && v && typeof v === "object") {
        if (propsOnly) out.push(...Object.keys(v));
        Object.values(v).forEach((child) => schemaKeys(child, propsOnly, out));
      } else { if (!propsOnly) out.push(k); schemaKeys(v, propsOnly, out); }
    }
  }
  return out;
}

describe("coach tool registry and input schemas", () => {
  it("freezes 18 tools (15 read, 3 draft), caps, descriptions, forbidden names, and allowed keywords", () => {
    expect(REGISTRY).toHaveLength(18);
    expect([...TOOL_NAMES]).toEqual([
      "get_day", "get_plan", "get_entries", "get_recipes", "get_week_totals", "get_targets",
      "get_expenditure_status", "search_foods", "lookup", "get_constraints", "get_recent_gut_log",
      "draft_log_entry", "compose_meal", "suggest_options", "preview_skip", "get_body_days", "get_training", "get_shopping",
    ]);
    expect(REGISTRY.filter((t) => t.effect === "read")).toHaveLength(15);
    expect(REGISTRY.filter((t) => t.effect === "draft").map((t) => t.name))
      .toEqual(["draft_log_entry", "compose_meal", "suggest_options"]);
    for (const tool of REGISTRY) {
      expect(tool.maxCallsPerTurn).toBeGreaterThan(0);
      expect(tool.maxCallsPerTurn).toBeLessThanOrEqual(tool.name === "search_foods" ? 6 : 3);
      expect(tool.description.length).toBeGreaterThan(20);
      for (const name of schemaKeys(z.toJSONSchema(tool.input), true)) {
        expect(FORBIDDEN_FIELDS, `${tool.name}.${name}`).not.toContain(name.toLowerCase());
      }
    }
    expect(lookupTool("draft_log_entry")!.maxCallsPerTurn).toBe(1);
    for (const spec of buildToolSpec(COACH_REGISTRY)) {
      for (const key of schemaKeys(spec.inputSchema, false)) expect(ALLOWED_SCHEMA_KEYS.has(key), `${spec.name}: ${key}`).toBe(true);
    }
  });
  it("looks up tools by own value only and validates lookup, draft_log_entry, and suggest_options", () => {
    expect(lookupTool("get_day")!.name).toBe("get_day");
    for (const bad of ["__proto__", "constructor", "prototype", "toString", "set_targets"]) expect(lookupTool(bad)).toBeUndefined();
    const ok = [true, false];
    const lookup = lookupTool("lookup")!;
    expect(lookup).toMatchObject({ maxCallsPerTurn: 1, effect: "read" });
    expect([{ subject: "a".repeat(80) }, { subject: "a".repeat(81) }, { subject: "" }, {}]
      .map((v) => lookup.input.safeParse(v).success)).toEqual([true, false, false, false]);
    const draft = lookupTool("draft_log_entry")!;
    expect([{ slot: "meal-2", items: [{ name: "rice", grams: 150 }] }, { slot: "second-breakfast", items: [{ name: "rice", grams: 150 }] },
      { slot: "meal-2", items: [] }].map((v) => draft.input.safeParse(v).success)).toEqual([true, false, false]);
    const suggest = lookupTool("suggest_options")!;
    expect(suggest.input.parse({ kind: "snack" })).toEqual({ kind: "snack", count: 3 });
    expect([{ kind: "meal", count: 5 }, { kind: "recipe", count: 0 }, { kind: "snack", count: 6 }]
      .map((v) => suggest.input.safeParse(v).success)).toEqual([...ok, false]);
  });
});

describe("coach turn types and scope", () => {
  const base = { threadId: null, messageId: "3f1b1a2c-0000-4000-8000-000000000001", text: "Suggest options" };
  const card: CoachScope = { kind: "component", slotId: "meal-2", date: "2026-10-04" };
  const today: CoachScope = { kind: "page", page: "today", date: "2026-10-04" };
  const history = { historySourceThreadId: "00000000-0000-4000-8000-000000000002" };
  const parses = (over: Record<string, unknown>) => coachTurnRequestSchema.safeParse({ ...base, ...over }).success;
  const planSource = { title: "Pad thai", ingredients: ["rice noodles", "tofu"] };

  it("validates request fields, plan sources, history, slots, and response shape", () => {
    const cases: [Record<string, unknown>, boolean][] = [
      [{ text: "what should I eat" }, true], [{ planningSlot: "meal-4" }, true], [{ planningSlot: "coffee" }, false],
      [{ planningSlot: "meal-7" }, false], [{ messageId: "1", text: "hi" }, false], [{ text: "x".repeat(2001) }, false],
      [{ text: "" }, false], [history, true], [{ ...history, surface: "plan" }, false], [{ ...history, planningSlot: "meal-4" }, false],
      [{ surface: "plan" }, true], [{ surface: "weekly_review" }, false], [{ surface: "plan", planSource }, true],
      [{ planSource }, false], [{ surface: "plan", planSource: { title: null, ingredients: Array(16).fill("rice") } }, false],
      [{ surface: "plan", planSource: { title: "x".repeat(61), ingredients: [] } }, false],
      [{ surface: "plan", planSkipped: ["Tofu bowl"] }, true], [{ planSkipped: ["Tofu bowl"] }, false],
      [{ surface: "plan", planSkipped: Array(9).fill("Rice") }, false],
    ];
    for (const [over, ok] of cases) expect(parses(over), JSON.stringify(over)).toBe(ok);
    expect([...SLOT_IDS]).toEqual(["coffee", "pouches-pre", "post-refuel", "meal-1", "meal-2",
      "meal-3", "meal-4", "meal-5", "meal-6", "hot-chocolate"]);
    const resp: CoachTurnResponse = { threadId: "thread-1", suggestions: [], actions: [], messages: [], draft: null,
      deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "model-1" } };
    expect(resp.actions).toEqual([]);
  });

  it("validates scope combinations, allowed actions, clock, slot, thread kind, and guidance", () => {
    const expectReq = (over: Record<string, unknown>, ok: boolean) => expect(parses(over), JSON.stringify(over)).toBe(ok);
    const badScopes = [{ scope: { kind: "page", page: "activity" } },
      { scope: { kind: "component", slotId: "meal-9", date: "2026-10-04" } },
      { scope: { kind: "component", slotId: "meal-1", date: "Oct 4" } }, { scope: { kind: "global", page: "today" } },
      { scope: today, surface: "plan" }, { scope: card, planSlot: "meal-2" }, { ...history, scope: card }];
    for (const scope of [card, today, { kind: "page", page: "foods" }, { kind: "global" }]) expectReq({ scope }, true);
    expect(coachTurnRequestSchema.parse(base)).not.toHaveProperty("scope");
    for (const over of badScopes) expectReq(over, false);
    expect([parses({ ...history, scope: today }), parses({ ...history, scope: { kind: "global" } })]).toEqual([true, true]);
    expect([allowedKinds(undefined), allowedKinds({ kind: "global" })]).toEqual([null, null]);
    const pageFoods = allowedKinds({ kind: "page", page: "foods" });
    expect([pageFoods?.has("add_to_avoid"), pageFoods?.has("log_meal"),
      allowedKinds({ kind: "page", page: "body" })?.has("log_weight"),
      allowedKinds({ kind: "page", page: "settings" })?.has("set_targets"),
      allowedKinds(today)?.has("log_water"), allowedKinds(today)?.has("update_profile")])
      .toEqual([true, false, true, true, true, false]);
    const actions = [
      { kind: "set_slot_item", slot: "meal-2", date: "2026-10-04" },
      { kind: "set_slot_item", slot: "meal-3", date: "2026-10-04" },
      { kind: "set_slot_item", slot: "meal-2", date: "2026-10-05" },
      { kind: "set_slot_meal", slot: "meal-2", date: "2026-10-04", from: "2026-10-04", through: "2026-10-10" },
      { kind: "log_water", cups: 2 }, { kind: "log_meal", slot: "meal-2", date: "2026-10-04" },
    ] as const;
    expect(actionsInScope(actions, card).map((a) => `${a.kind}:${"slot" in a ? a.slot : ""}`))
      .toEqual(["set_slot_item:meal-2", "log_meal:meal-2"]);
    expect(actionsInScope(actions, undefined)).toHaveLength(actions.length);
    const req = { ...base, now: "2026-10-06T15:00:00Z", tz: "UTC", scope: card };
    expect(accountClock(req, 0)).toEqual({ now: "2026-10-06T15:00:00.000Z", tz: "UTC", date: "2026-10-04" });
    expect([accountClock({ ...req, scope: { kind: "global" } }, 0).date,
      scopeDate({ kind: "page", page: "foods" }), scopeSlot(card),
      planSlotOf({ ...base, scope: card }), planSlotOf({ ...base, scope: today }),
      threadKindFor(undefined, card), threadKindFor(undefined, today), threadKindFor(undefined, undefined)])
      .toEqual(["2026-10-06", null, "meal-2", "meal-2", null, "plan", "chat", "chat"]);
    expect([scopeGuidance(undefined), scopeGuidance({ kind: "global" })]).toEqual([[], []]);
    expect(scopeGuidance(card)[0]).toContain("meal-2 meal card for 2026-10-04");
    expect(scopeGuidance({ kind: "page", page: "foods" })[0]).toContain("Foods");
  });
});

describe("snackTarget", () => {
  it.each([
    [{ kcal: 900, protein: 90, carbs: 120, fat: 30 }, 300, undefined, { kcal: 300, protein: 30, carbs: 40, fat: 10 }],
    [{ kcal: 240, protein: 20, carbs: 25, fat: 8 }, 300, undefined, { kcal: 240, protein: 20, carbs: 25, fat: 8 }],
    [{ kcal: 900, protein: 90, carbs: 120, fat: 30 }, 300, { kcal: 600, protein: 60, carbs: 70, fat: 20 },
      { kcal: 300, protein: 30, carbs: 40, fat: 10 }],
    [{ kcal: 0, protein: 10, carbs: 10, fat: 5 }, 300, undefined, "nothing-left"],
  ])("computes snack target for %o", (rem, cap, slotTarget, expected) => {
    expect(snackTarget(rem, cap, slotTarget)).toEqual(expected);
  });
});

describe("taste-chips confirm, message view, undo, and unlogged meal read", () => {
  const CARD: TasteChipsProposal = { kind: "taste_chips_proposal", v: 1, id: "p1",
    dislikes: [{ key: "t:soft", label: "Soft", p: 0.97 }, { key: "t:slimy", label: "Slimy", p: 0.9 }],
    cuisines: [{ key: "latin_american", label: "Latin American", p: 0.94 }] };
  const MSG = "0b9f8a77-3c1d-4e2f-8a6b-5d4c3b2a1f00";
  const ACT = "6f1c2f0e-4b7a-4a8e-9d2b-0c7d5e2a9b11";
  const NOW = new Date("2026-10-06T12:00:00Z");
  const RECEIPT = { action_id: ACT, added_dislikes: ["t:soft"], added_cuisines: ["latin_american"] };
  const rec = (patch: Partial<UndoRow> = {}): UndoRow => ({
    id: "r1", user_id: "u1", thread_id: "t1", message_id: MSG, action_id: ACT, kind: "confirm_taste_chips",
    inverse: {}, expected_rev: null, created_at: "2026-10-06T11:00:00Z", undone_at: null,
    expires_at: "2026-10-13T11:00:00Z", record_mode: "taste_v1", source_check: null, ...patch,
  });

  it("validates confirm requests, assistant-only message view, and taste Undo lifecycle", async () => {
    const req = coachConfirmRequest(CARD, MSG, { dislikes: ["t:soft", "t:soft"], cuisines: ["latin_american"] }, ACT);
    expect([req, tasteConfirmRequestSchema.safeParse(req).success]).toEqual([{ actionId: ACT, source: "coach",
      dislikes: ["t:soft"], cuisines: ["latin_american"], coach: { messageId: MSG, proposalId: "p1" } }, true]);
    for (const bad of [{ dislikes: [], cuisines: [] }, { dislikes: ["t:bitter"], cuisines: [] }, { dislikes: [], cuisines: ["korean"] }]) {
      expect(coachConfirmRequest(CARD, MSG, bad, ACT)).toBeNull();
    }
    const row = (role: "user" | "assistant", tasteChips: unknown) => ({ id: "m1", role, content: "x", seq: 1, tool_calls: { tasteChips } });
    expect([toMessageView(row("assistant", CARD)).tasteChips, toMessageView(row("user", CARD)).tasteChips,
      toMessageView(row("assistant", { ...CARD, dislikes: [{ key: "f:Okra", label: "x", p: 0.9 }] })).tasteChips,
      toMessageView(row("assistant", undefined)).tasteChips]).toEqual([CARD, undefined, undefined, undefined]);
    const view = toUndoView(rec(), NOW, null, RECEIPT);
    expect([view.card, view.serverUndoable,
      toUndoView(rec({ undone_at: "2026-10-06T11:30:00Z" }), NOW, null, RECEIPT).serverUndoable,
      toUndoView(rec({ expires_at: "2026-10-06T11:59:00Z" }), NOW, null, RECEIPT).serverUndoable])
      .toEqual([{ type: "taste", kind: "confirm_taste_chips", title: "Taste preferences added",
        added: { dislikes: ["t:soft"], cuisines: ["latin_american"] }, complete: true }, true, false, false]);
    const missing = toUndoView(rec(), NOW, null, null);
    expect([missing.card, missing.serverUndoable]).toEqual([expect.objectContaining({ type: "taste", complete: false }), false]);
    const rpc = vi.fn();
    await expect(performUndo({ from: () => queryChain({ data: rec(), error: null }), rpc } as never, "u1", "r1", { local: true }, NOW))
      .rejects.toMatchObject({ status: 409, code: "undo_receipt_record" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("reads owner log entries by local date, ignores deleted rows, and skips future/aborted reads", async () => {
    const iso = "2026-10-06T05:30:00.000Z";
    const req = { threadId: null, messageId: "m1", text: "", now: iso, tz: "America/Denver" };
    const entries = (rows: Record<string, unknown>[], error: Error | null = null) => {
      const calls: unknown[][] = [];
      const from = (table: string) => {
        calls.push(["from", table]);
        const filters: Record<string, unknown> = {};
        let limit = Infinity;
        const chain = {
          select: (f: string) => (calls.push(["select", f]), chain),
          eq: (f: string, v: unknown) => (calls.push(["eq", f, v]), filters[f] = v, chain),
          is: (f: string, v: unknown) => (calls.push(["is", f, v]), filters[f] = v, chain),
          limit: (n: number) => (calls.push(["limit", n]), limit = n, chain),
          then: (resolve: (r: unknown) => unknown) => Promise.resolve(resolve({
            data: rows.filter((r) => Object.entries(filters).every(([k, v]) => r[k] === v)).slice(0, limit), error,
          })),
        };
        return chain;
      };
      return { client: { from } as never, calls };
    };
    const today = accountClock(req, 0);
    expect(today.date).toBe("2026-10-05");
    const first = entries([{ id: "other", user_id: "other", local_date: "2026-10-05", deleted_at: null }]);
    expect(await hasUnloggedMeal(first.client, "u1", today)).toBe(true);
    expect(first.calls).toEqual([["from", "log_entries"], ["select", "id"], ["eq", "user_id", "u1"],
      ["eq", "local_date", "2026-10-05"], ["is", "deleted_at", null], ["limit", 1]]);
    const past = accountClock({ ...req, scope: { kind: "page", page: "today", date: "2026-10-04" } }, 0);
    const rows: Record<string, unknown>[] = [{ id: "deleted", user_id: "u1", local_date: "2026-10-04", deleted_at: iso }];
    expect(await hasUnloggedMeal(entries(rows).client, "u1", past)).toBe(true);
    rows.push({ id: "live", user_id: "u1", local_date: "2026-10-04", deleted_at: null });
    expect(await hasUnloggedMeal(entries(rows).client, "u1", past)).toBe(false);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const read = vi.fn().mockResolvedValue(false);
      const future = accountClock({ ...req, scope: { kind: "page", page: "today", date: "2026-10-06" } }, 0);
      expect(await hasUnloggedMeal({} as never, "u1", future, read)).toBe(false);
      expect(read).not.toHaveBeenCalled();
      expect(await hasUnloggedMeal(entries([], new Error("offline")).client, "u1", today)).toBe(false);
      expect(warn).toHaveBeenCalledWith("coach log entry read failed", { userId: "u1" });
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockClear();
      const controller = new AbortController();
      controller.abort();
      expect(await hasUnloggedMeal({} as never, "u1", today, read, controller.signal)).toBe(false);
      expect([read.mock.calls.length, warn.mock.calls.length]).toEqual([0, 0]);
    } finally { warn.mockRestore(); }
    const abortSignal = vi.fn().mockReturnValue({ data: [], error: null });
    const abortClient = { from: () => ({ select() { return this; }, eq() { return this; },
      is() { return this; }, limit() { return this; }, abortSignal }) } as never;
    const signal = new AbortController().signal;
    expect(await hasUnloggedMeal(abortClient, "u1", today, undefined, signal)).toBe(true);
    expect(abortSignal).toHaveBeenCalledWith(signal);
  });
});
