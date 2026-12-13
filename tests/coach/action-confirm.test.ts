/**
 * Owner decision 2026-12-08 (F-119): the coach applies every action on its own, with Undo, except
 * one that removes food-safety protection (`remove_from_avoid`, `add_to_eats` on a food the full
 * policy has not cleared). That one is a proposal: the ledger holds it as `proposed`, never
 * `pending`, and the dispatcher refuses it without `confirmed`.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import type { CoachAction } from "@/lib/coach/actions";
import { ACTION_KINDS, actionSpecFor } from "@/lib/coach/actions";
import { needsConfirmation } from "@/lib/coach/actions/confirm";
import { initialChatState, nextChatState, SUPERSEDED_COPY, type ChatState } from "@/lib/coach/chat-state";
import { withServerUndos } from "@/components/coach/server-undo";
import type { CoachUndoView } from "@/lib/coach/undo-client";
import { nextPendingAction } from "@/components/coach/CoachShell";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";

const mocks = vi.hoisted(() => ({ apply: vi.fn(), startRecording: vi.fn() }));
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/coach/actions/apply", () => ({
  applyBindingFor: () => ({ apply: mocks.apply, undo: vi.fn() }),
}));
vi.mock("@/lib/coach/undo-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach/undo-client")>(),
  startRecording: mocks.startRecording,
}));

const { applyCoachAction } = await import("@/lib/coach/apply-client");

const PEANUT = "11111111-1111-4111-8111-111111111111";
const named = (verdict: "allowed" | "blocked" | "unverified") => ({
  name: "Peanuts, roasted", foodRefId: PEANUT, catalogFoodRevisionId: 1, kcalPer100g: 585,
  proteinPer100g: 24, carbsPer100g: 21, fatPer100g: 50, verdict,
});

const GATED: CoachAction[] = [
  { actionId: "g1", kind: "remove_from_avoid", flagged: [], ...named("blocked") },
  { actionId: "g2", kind: "add_to_eats", flagged: ["Peanuts, roasted"], ...named("blocked") },
  { actionId: "g3", kind: "add_to_eats", flagged: [], ...named("unverified") },
] as CoachAction[];

// Every other kind applies on its own, with Undo, including the ones that change or delete data.
const UNGATED: CoachAction[] = [
  { actionId: "u1", kind: "add_to_eats", flagged: [], ...named("allowed") },
  { actionId: "u2", kind: "move_slot", date: "2026-12-08", slot: "meal-3", time: "19:30", flagged: [] },
  { actionId: "u3", kind: "add_to_avoid", flagged: [], ...named("allowed") },
  { actionId: "u4", kind: "set_targets", dayType: "both", kcal: null, proteinG: 50, flagged: [] },
  { actionId: "u5", kind: "update_profile", weightKg: 50, goal: "maintain", flagged: [] },
  { actionId: "u6", kind: "delete_entry", entryId: "e1", what: "breakfast", flagged: [] },
] as CoachAction[];

function delivered(actions: CoachAction[], state: ChatState = initialChatState("t1")): ChatState {
  return nextChatState(state, { type: "turn", response: {
    threadId: "t1", suggestions: [], actions, draft: null, deflected: false, toolsUsed: [],
    model: { provider: "gemini", modelId: "m" },
    messages: [{ id: "m1", role: "assistant", content: "Done.", seq: 2 }],
  } });
}

const statusOf = (state: ChatState, id: string) =>
  state.actions.find((entry) => entry.action.actionId === id)?.status;

describe("needsConfirmation", () => {
  it.each(GATED.map((action) => [action.kind, action] as const))("gates %s", (_kind, action) => {
    expect(needsConfirmation(action)).toBe(true);
  });
  it.each(UNGATED.map((action) => [action.kind, action] as const))("does not gate %s", (_kind, action) => {
    expect(needsConfirmation(action)).toBe(false);
  });
  it("update_profile cannot carry an allergen, condition or dietary rule, so it never needs one", () => {
    const parsed = actionSpecFor("update_profile")!.input.parse({ kind: "update_profile", weightKg: 70,
      avoid_allergens: [], conditions: [], custom_rules: [], profileRules: [], avoid_food_ref_ids: [] });
    expect(Object.keys(parsed)).toEqual(["kind", "weightKg"]);
  });
});

describe("chat ledger: a gated action waits for the user's tap", () => {
  it.each(GATED.map((action) => [action.kind, action] as const))(
    "%s is delivered as proposed and nothing is queued to apply", (_kind, action) => {
      const state = delivered([action]);
      expect(statusOf(state, action.actionId)).toBe("proposed");
      expect(nextPendingAction(state.actions)).toBeUndefined();
    });

  it("an ungated action in the same turn still applies at once", () => {
    const state = delivered([...GATED, ...UNGATED]);
    expect(GATED.map((a) => statusOf(state, a.actionId))).toEqual(Array(GATED.length).fill("proposed"));
    expect(UNGATED.map((a) => statusOf(state, a.actionId))).toEqual(Array(UNGATED.length).fill("pending"));
  });

  it("a tapped card's gated action is proposed too (compose_action)", () => {
    const state = nextChatState(initialChatState("t1"),
      { type: "compose_action", action: GATED[0], messageId: "m1" });
    expect(statusOf(state, "g1")).toBe("proposed");
    expect(nextPendingAction(state.actions)).toBeUndefined();
  });

  it.each(GATED.map((action) => [action.kind, action] as const))(
    "confirm queues %s once", (_kind, action) => {
      const proposed = delivered([action]);
      const confirmed = nextChatState(proposed, { type: "action_confirm", actionId: action.actionId });
      expect(statusOf(confirmed, action.actionId)).toBe("pending");
      expect(nextPendingAction(confirmed.actions)?.confirmed).toBe(true);
      // A second tap on a card that is already applying changes nothing.
      expect(nextChatState(confirmed, { type: "action_confirm", actionId: action.actionId })).toBe(confirmed);
    });

  it.each(GATED.map((action) => [action.kind, action] as const))(
    "dismiss leaves %s unapplied for good", (_kind, action) => {
      const proposed = delivered([action]);
      const dismissed = nextChatState(proposed, { type: "action_dismiss", actionId: action.actionId });
      expect(statusOf(dismissed, action.actionId)).toBe("dismissed");
      expect(nextPendingAction(dismissed.actions)).toBeUndefined();
      expect(nextChatState(dismissed, { type: "action_confirm", actionId: action.actionId })).toBe(dismissed);
      expect(nextChatState(dismissed, { type: "action_retry", actionId: action.actionId })).toBe(dismissed);
    });

  it("a reload keeps a proposal a proposal", () => {
    const proposed = delivered([GATED[0]]);
    const restored = nextChatState(initialChatState("t1"),
      { type: "restore", messages: proposed.messages, actions: proposed.actions });
    expect(statusOf(restored, "g1")).toBe("proposed");
    expect(nextPendingAction(restored.actions)).toBeUndefined();
  });

  it("Retry on a gated action that was never confirmed asks again instead of applying", () => {
    // A ledger cached before this fix holds a gated action as pending; a reload marks it failed.
    const legacy = nextChatState(initialChatState("t1"), { type: "restore", messages: [],
      actions: [{ action: GATED[0], status: "pending", messageId: null }] });
    expect(statusOf(legacy, "g1")).toBe("failed");
    const retried = nextChatState(legacy, { type: "action_retry", actionId: "g1" });
    expect(statusOf(retried, "g1")).toBe("proposed");
    expect(nextPendingAction(retried.actions)).toBeUndefined();
  });

  it("an apply that finds the action gated after all asks again, even after a Confirm", () => {
    const queued = delivered([UNGATED[0]]);
    const asked = nextChatState(queued, { type: "action_failed", actionId: "u1",
      reason: "Peanuts, roasted is on your Avoid list now.", askConfirm: true });
    const entry = asked.actions[0];
    expect(entry).toMatchObject({ status: "proposed", reason: "Peanuts, roasted is on your Avoid list now." });
    expect(entry.confirmed).toBeUndefined();
    expect(nextPendingAction(asked.actions)).toBeUndefined();
    const confirmed = nextChatState(asked, { type: "action_confirm", actionId: "u1" });
    expect(nextPendingAction(confirmed.actions)).toMatchObject({ confirmed: true });
  });
});

describe("proposal lifecycle (review WARN 4)", () => {
  const older = GATED[0];
  const newer: CoachAction = { ...UNGATED[2], actionId: "newer", name: "peanuts, roasted" } as CoachAction;

  it("a newer mark for the same food ends the older proposal, which can no longer be confirmed", () => {
    const first = delivered([older]);
    const second = nextChatState(first, { type: "turn", response: { threadId: "t1", suggestions: [],
      actions: [newer], draft: null, deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "m" },
      messages: [{ id: "m3", role: "assistant", content: "Done.", seq: 4 }] } });
    expect(second.actions.find((entry) => entry.action.actionId === "g1"))
      .toMatchObject({ status: "dismissed", reason: SUPERSEDED_COPY });
    const stale = nextChatState(second, { type: "action_confirm", actionId: "g1" });
    expect(stale).toBe(second);
  });

  it("a tapped card's mark for the same food ends the proposal too", () => {
    const state = nextChatState(delivered([older]), { type: "compose_action", action: newer, messageId: "m1" });
    expect(statusOf(state, "g1")).toBe("dismissed");
  });

  it("a mark for another food leaves the proposal open", () => {
    const other = { ...newer, actionId: "other", name: "Almonds" } as CoachAction;
    const state = nextChatState(delivered([older]), { type: "compose_action", action: other, messageId: "m1" });
    expect(statusOf(state, "g1")).toBe("proposed");
  });

  it("a reload with no cached ledger shows no card and applies nothing", () => {
    const proposed = delivered([older]);
    const restored = nextChatState(initialChatState("t1"), { type: "restore", messages: proposed.messages });
    expect(restored.actions).toEqual([]);
    expect(nextPendingAction(restored.actions)).toBeUndefined();
  });

  it("a server record of the change shows it applied, with no second Confirm", () => {
    const state = delivered([older]);
    const record: CoachUndoView = {
      id: "r1", actionId: "g1", kind: "remove_from_avoid", threadId: "t1", messageId: "m1",
      createdAt: "2026-12-08T12:00:00Z", expiresAt: "2026-12-15T12:00:00Z", undoneAt: null,
      expired: false, serverUndoable: true, card: { type: "generic", kind: "remove_from_avoid", title: "Coach change" },
    };
    const [shown] = withServerUndos(state.messages, state.actions, [record], {});
    expect(shown).toMatchObject({ status: "applied", serverUndoable: true });
    expect(withServerUndos(state.messages, state.actions, [{ ...record, undoneAt: "2026-12-08T13:00:00Z" }], {})[0].status)
      .toBe("undone");
  });
});

describe("kinds that apply on their own keep a working Undo", () => {
  // Review BLOCK 1 was answered by the owner decision: these apply at once, so each needs its Undo.
  it.each(["remove_slot_item", "set_slot_item", "set_slot_meal", "move_slot", "shift_schedule", "move_entry",
    "remove_from_eats", "log_weight", "restore_slot", "set_shopping_focus", "set_targets", "delete_entry",
    "update_profile"])("%s has an Undo binding", async (kind) => {
    const { applyBindingFor } = await vi.importActual<typeof import("@/lib/coach/actions/apply")>(
      "@/lib/coach/actions/apply");
    expect(typeof applyBindingFor(kind)?.undo).toBe("function");
  });

  it("a set_targets card names a pin it clears (review WARN 5)", () => {
    const title = actionSpecFor("set_targets")!.card.title(UNGATED[3]);
    expect(title).toBe("Both days kcal back to automatic · 50 g protein");
  });
});

describe("applyCoachAction: the dispatcher refuses an unconfirmed gated action", () => {
  beforeEach(async () => {
    mocks.apply.mockReset().mockResolvedValue({ status: "applied", token: { kind: "x" } });
    mocks.startRecording.mockReset();
    await resetTestAccount();
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value); },
      removeItem: (key: string) => { storage.delete(key); },
    });
  });

  it.each(GATED.map((action) => [action.kind, action] as const))(
    "%s without confirmation writes nothing", async (_kind, action) => {
      const result = await applyCoachAction({ ...action, actionId: `${action.actionId}-x` }, { owner: TEST_USER, rules: STAMP, tz: "UTC" });
      expect(result.status).toBe("failed");
      expect(mocks.apply).not.toHaveBeenCalled();
    });

  it.each(GATED.map((action) => [action.kind, action] as const))(
    "%s confirmed applies once", async (_kind, action) => {
      const id = `${action.actionId}-y`;
      const first = await applyCoachAction({ ...action, actionId: id }, { owner: TEST_USER, rules: STAMP, tz: "UTC", confirmed: true });
      const again = await applyCoachAction({ ...action, actionId: id }, { owner: TEST_USER, rules: STAMP, tz: "UTC", confirmed: true });
      expect(first.status).toBe("applied");
      expect(again.status).toBe("applied");
      expect(mocks.apply).toHaveBeenCalledTimes(1);
    });

  it("an ungated action needs no confirmation", async () => {
    const result = await applyCoachAction({ ...UNGATED[1], actionId: "u2-z" }, { owner: TEST_USER, rules: STAMP, tz: "UTC" });
    expect(result.status).toBe("applied");
    expect(mocks.apply).toHaveBeenCalledTimes(1);
  });

  // Every registered kind, its food allowed and the rules the ones it was judged under. Only
  // taking a food off Avoid, which always asked, still needs the Confirm tap.
  it.each(ACTION_KINDS)("%s applies under unchanged rules with no new prompt", async (kind) => {
    const food = { ...named("allowed"), grams: 100 };
    const action = { ...food, kind, actionId: `plain-${kind}`, date: "2026-12-08", slot: "meal-1", flagged: [],
      item: food, items: [food], names: ["oat milk"] } as unknown as CoachAction;
    const asks = kind === "remove_from_avoid";
    expect(needsConfirmation(action)).toBe(asks);
    const result = await applyCoachAction(action, { owner: TEST_USER, rules: STAMP, tz: "UTC", ...(asks ? { confirmed: true } : {}) });
    expect(result).toMatchObject({ status: "applied" });
    expect(mocks.apply).toHaveBeenCalledTimes(1);
  });
});
