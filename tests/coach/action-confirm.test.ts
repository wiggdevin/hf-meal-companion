/** F-119: what weakens food safety, sets the targets or changes several days waits until Confirm; all else applies with Undo. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import { stubLocalStorage } from "./_w4c1_helpers";
import { ACTION_KINDS, actionSpecFor, type CoachAction } from "@/lib/coach/actions";
import { needsConfirmation } from "@/lib/coach/actions/confirm";
import { initialChatState, nextChatState, SUPERSEDED_COPY, type ChatState } from "@/lib/coach/chat-state";
import { withServerUndos } from "@/components/coach/server-undo";
import type { CoachUndoView } from "@/lib/coach/undo-client";
import { nextPendingAction } from "@/components/coach/CoachShell";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";

const mocks = vi.hoisted(() => ({ apply: vi.fn(), startRecording: vi.fn() }));
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/coach/actions/apply", () => ({ applyBindingFor: () => ({ apply: mocks.apply, undo: vi.fn() }) }));
vi.mock("@/lib/coach/undo-client", async (orig) => ({
  ...await orig<typeof import("@/lib/coach/undo-client")>(), startRecording: mocks.startRecording,
}));
const { applyCoachAction } = await import("@/lib/coach/apply-client");

const named = (verdict: "allowed" | "blocked" | "unverified") => ({ name: "Peanuts, roasted",
  foodRefId: "11111111-1111-4111-8111-111111111111", catalogFoodRevisionId: 1, kcalPer100g: 585,
  proteinPer100g: 24, carbsPer100g: 21, fatPer100g: 50, verdict });
const GATED = [
  { actionId: "g1", kind: "remove_from_avoid", flagged: [], ...named("blocked") },
  { actionId: "g2", kind: "add_to_eats", flagged: ["Peanuts, roasted"], ...named("blocked") },
  { actionId: "g3", kind: "add_to_eats", flagged: [], ...named("unverified") },
  { actionId: "g4", kind: "set_targets", dayType: "both", kcal: null, proteinG: 50, flagged: [] },
  { actionId: "g5", kind: "update_profile", weightKg: 50, goal: "maintain", flagged: [] },
  { actionId: "g6", kind: "update_profile", activityLevel: "light", flagged: [] },
  { actionId: "g7", kind: "set_slot_meal", slot: "meal-1", items: [], dates: ["2026-12-08", "2026-12-09"], from: "2026-12-08", flagged: [] },
  { actionId: "g8", kind: "log_meal", date: "2026-12-08", slot: "snack", title: "Peanuts", items: [{ ...named("unverified"), grams: 30 }], confirm: true, flagged: [] },
] as CoachAction[];
const UNGATED = [
  { actionId: "u1", kind: "add_to_eats", flagged: [], ...named("allowed") },
  { actionId: "u2", kind: "move_slot", date: "2026-12-08", slot: "meal-3", time: "19:30", flagged: [] },
  { actionId: "u3", kind: "add_to_avoid", flagged: [], ...named("allowed") },
  { actionId: "u4", kind: "set_slot_meal", slot: "meal-1", items: [], dates: ["2026-12-08", "2026-12-08"], from: "2026-12-08", flagged: [] },
  { actionId: "u5", kind: "update_profile", weightKg: 50, birthYear: 1990, trainingWeekdays: [1], flagged: [] },
  { actionId: "u6", kind: "delete_entry", entryId: "e1", what: "breakfast", flagged: [] },
  { actionId: "u7", kind: "log_meal", date: "2026-12-08", slot: "snack", title: "Peanuts", items: [{ ...named("unverified"), grams: 30 }], flagged: [] },
] as CoachAction[];
const turn = (actions: CoachAction[], state = initialChatState("t1"), id = "m1", seq = 2) =>
  nextChatState(state, { type: "turn", response: { threadId: "t1", suggestions: [], actions, draft: null, deflected: false,
    toolsUsed: [], model: { provider: "gemini", modelId: "m" }, messages: [{ id, role: "assistant", content: "Done.", seq }] } });
const st = (state: ChatState, id: string) => state.actions.find((e) => e.action.actionId === id)?.status;

describe("needsConfirmation, ledger & lifecycle", () => {
  it("gates only what weakens food safety, sets the targets or changes several days, strips profile policy fields, and enforces proposal transitions", async () => {
    expect([...GATED.map(needsConfirmation), ...UNGATED.map(needsConfirmation)])
      .toEqual([...GATED.map(() => true), ...UNGATED.map(() => false)]);
    expect(Object.keys(actionSpecFor("update_profile")!.input.parse({ kind: "update_profile", weightKg: 70,
      avoid_allergens: [], conditions: [], custom_rules: [], profileRules: [], avoid_food_ref_ids: [] })))
      .toEqual(["kind", "weightKg"]);
    for (const a of GATED) {
      const p = turn([a]); const c = nextChatState(p, { type: "action_confirm", actionId: a.actionId });
      const d = nextChatState(p, { type: "action_dismiss", actionId: a.actionId });
      expect([st(p, a.actionId), nextPendingAction(p.actions)]).toEqual(["proposed", undefined]);
      expect([st(c, a.actionId), nextPendingAction(c.actions)?.confirmed]).toEqual(["pending", true]);
      expect(nextChatState(c, { type: "action_confirm", actionId: a.actionId })).toBe(c);
      expect([st(d, a.actionId), nextPendingAction(d.actions)]).toEqual(["dismissed", undefined]);
      expect(nextChatState(d, { type: "action_confirm", actionId: a.actionId })).toBe(d);
      expect(nextChatState(d, { type: "action_retry", actionId: a.actionId })).toBe(d);
    }
    const mixed = turn([...GATED, ...UNGATED]);
    expect(GATED.map((a) => st(mixed, a.actionId))).toEqual(GATED.map(() => "proposed"));
    expect(UNGATED.map((a) => st(mixed, a.actionId))).toEqual(UNGATED.map(() => "pending"));
    const comp = nextChatState(initialChatState("t1"), { type: "compose_action", action: GATED[0], messageId: "m1" });
    expect([st(comp, "g1"), nextPendingAction(comp.actions)]).toEqual(["proposed", undefined]);
    const proposed = turn([GATED[0]]);
    const restored = nextChatState(initialChatState("t1"), { type: "restore", messages: proposed.messages, actions: proposed.actions });
    expect([st(restored, "g1"), nextPendingAction(restored.actions)]).toEqual(["proposed", undefined]);
    const legacy = nextChatState(initialChatState("t1"),
      { type: "restore", messages: [], actions: [{ action: GATED[0], status: "pending", messageId: null }] });
    const retried = nextChatState(legacy, { type: "action_retry", actionId: "g1" });
    expect([st(legacy, "g1"), st(retried, "g1"), nextPendingAction(retried.actions)]).toEqual(["failed", "proposed", undefined]);
    const asked = nextChatState(turn([UNGATED[0]]), { type: "action_failed", actionId: "u1",
      reason: "Peanuts, roasted is on your Avoid list now.", askConfirm: true });
    expect(asked.actions[0]).toMatchObject({ status: "proposed", reason: "Peanuts, roasted is on your Avoid list now." });
    expect([asked.actions[0].confirmed, nextPendingAction(asked.actions)]).toEqual([undefined, undefined]);
    expect(nextPendingAction(nextChatState(asked, { type: "action_confirm", actionId: "u1" }).actions))
      .toMatchObject({ confirmed: true });

    const older = GATED[0];
    const newer = { ...UNGATED[2], actionId: "newer", name: "peanuts, roasted" } as CoachAction;
    const second = turn([newer], turn([older]), "m3", 4);
    expect(second.actions.find((e) => e.action.actionId === "g1")).toMatchObject({ status: "dismissed", reason: SUPERSEDED_COPY });
    expect(nextChatState(second, { type: "action_confirm", actionId: "g1" })).toBe(second);
    expect(st(nextChatState(turn([older]), { type: "compose_action", action: newer, messageId: "m1" }), "g1")).toBe("dismissed");
    expect(st(nextChatState(turn([older]), { type: "compose_action",
      action: { ...newer, actionId: "other", name: "Almonds" } as CoachAction, messageId: "m1" }), "g1")).toBe("proposed");
    const empty = nextChatState(initialChatState("t1"), { type: "restore", messages: proposed.messages });
    expect([empty.actions, nextPendingAction(empty.actions)]).toEqual([[], undefined]);
    const rec: CoachUndoView = { id: "r1", actionId: "g1", kind: "remove_from_avoid", threadId: "t1", messageId: "m1",
      createdAt: "2026-12-08T12:00:00Z", expiresAt: "2026-12-15T12:00:00Z", undoneAt: null, expired: false,
      serverUndoable: true, card: { type: "generic", kind: "remove_from_avoid", title: "Coach change" } };
    expect(withServerUndos(proposed.messages, proposed.actions, [rec], {})[0])
      .toMatchObject({ status: "applied", serverUndoable: true });
    expect(withServerUndos(proposed.messages, proposed.actions, [{ ...rec, undoneAt: "2026-12-08T13:00:00Z" }], {})[0].status)
      .toBe("undone");
    const { applyBindingFor } = await vi.importActual<typeof import("@/lib/coach/actions/apply")>("@/lib/coach/actions/apply");
    for (const k of ["remove_slot_item", "set_slot_item", "set_slot_meal", "move_slot", "shift_schedule", "move_entry",
      "remove_from_eats", "log_weight", "restore_slot", "set_shopping_focus", "set_targets", "delete_entry", "update_profile", "move_workout", "change_exercises", "change_runs", "log_workout", "correct_amount",
      "mark_eaten", "mark_not_eaten", "set_meal_times", "plan_meals", "set_reminder", "delete_reminder", "set_meal_count", "note_meal", "change_shopping_list", "build_shopping_list", "change_kitchen", "set_day_type", "remove_logged_food"]) {
      expect(typeof applyBindingFor(k)?.undo, k).toBe("function");
    }
    expect(actionSpecFor("set_targets")!.card.title(GATED[3])).toBe("Both days kcal back to automatic · 50 g protein");
  });
});

describe("applyCoachAction confirmation gate", () => {
  const opts = { owner: TEST_USER, rules: STAMP, tz: "UTC" };
  beforeEach(async () => {
    mocks.apply.mockReset().mockResolvedValue({ status: "applied", token: { kind: "x" } });
    mocks.startRecording.mockReset(); await resetTestAccount(); stubLocalStorage();
  });

  it("refuses unconfirmed gated actions, applies confirmed once, and runs all allowed kinds", async () => {
    for (const action of GATED) {
      mocks.apply.mockClear();
      expect((await applyCoachAction({ ...action, actionId: `${action.actionId}-x` }, opts)).status).toBe("failed");
      expect(mocks.apply).not.toHaveBeenCalled();
      const id = `${action.actionId}-y`;
      expect((await applyCoachAction({ ...action, actionId: id }, { ...opts, confirmed: true })).status).toBe("applied");
      expect((await applyCoachAction({ ...action, actionId: id }, { ...opts, confirmed: true })).status).toBe("applied");
      expect(mocks.apply).toHaveBeenCalledTimes(1);
    }
    mocks.apply.mockClear();
    expect((await applyCoachAction({ ...UNGATED[1], actionId: "u2-z" }, opts)).status).toBe("applied");
    expect(mocks.apply).toHaveBeenCalledTimes(1);
    const food = { ...named("allowed"), grams: 100 };
    for (const kind of ACTION_KINDS) {
      mocks.apply.mockClear();
      const action = { ...food, kind, actionId: `plain-${kind}`, date: "2026-12-08", slot: "meal-1",
        flagged: [], item: food, items: [food], names: ["oat milk"], meals: [{ date: "2026-12-08", slot: "meal-1", title: "Peanuts", items: [food] }] } as unknown as CoachAction;
      const asks = kind === "routine_change" || kind === "remove_from_avoid" || kind === "set_targets" || kind === "plan_meals";
      expect(needsConfirmation(action)).toBe(asks);
      expect(await applyCoachAction(action, { ...opts, ...(asks ? { confirmed: true } : {}) })).toMatchObject({ status: "applied" });
      expect(mocks.apply).toHaveBeenCalledTimes(1);
    }
  });
});
