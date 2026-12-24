import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import CoachChat, {
  COMPOSER_OFFLINE_COPY, CoachComposedCards, CoachErrorNotice, initialChatState, nextChatState, nextPendingAction,
} from "@/components/CoachChat";
import { draftForSuggestion } from "@/components/CoachSuggestions";
import CoachActionCard from "@/components/CoachActionCard";
import CoachComposedCard from "@/components/CoachComposedCard";
import { localDate, type ChatState } from "@/lib/coach/chat-state";
import type { CoachAction } from "@/lib/coach/actions";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { CoachDraft, CoachSuggestion } from "@/lib/coach/types";
import { useTz } from "@/tests/coach/_w4c1_helpers";

const moveAction: CoachAction = { actionId: "a1", kind: "move_slot", date: "2026-09-16", slot: "meal-3", time: "19:30", flagged: [] };
const moveToken = { kind: "move_slot" as const, date: "2026-09-16", slot: "meal-3" as const,
  baseMealId: "dinner", planned: [], previous: null };
const composedMeal: ComposedMeal = {
  wish: "chicken bowl", slot: "meal-2", anchorProtein: "Chicken",
  items: [{ name: "Chicken", foodRefId: "3f1b1a2c-0000-4000-8000-000000000001", catalogFoodRevisionId: 1,
    grams: 150, kcalPer100g: 200, proteinPer100g: 25, carbsPer100g: 10, fatPer100g: 5,
    macros: { kcal: 300, protein: 37.5, carbs: 15, fat: 7.5 }, verdict: "allowed" }],
  totals: { kcal: 300, protein: 37.5, carbs: 15, fat: 7.5 }, target: { kcal: 300, protein: 37.5, carbs: 15, fat: 7.5 },
  flagged: [], fitsTarget: true, fitNote: "Fits 100 % of the target", rankNote: "fits 100 %",
};
const threeMeals = () => [1, 2, 3].map((n) => ({ ...composedMeal, anchorProtein: `Protein ${n}`,
  items: composedMeal.items.map((i) => ({ ...i, name: `Protein ${n}` })) }));
const send = (id: string | null, messageId = "m1", text = "hi") =>
  nextChatState(initialChatState(id), { type: "send", messageId, text });
const turn = (state = initialChatState("t1"), over: Record<string, unknown> = {}) =>
  nextChatState(state, { type: "turn", response: {
    threadId: "t1", suggestions: [], actions: [], draft: null, deflected: false, toolsUsed: [],
    model: { provider: "gemini", modelId: "model" },
    messages: [{ id: "m2", role: "assistant", content: "ok", seq: 2 }], ...over,
  } as never });
const cardsHtml = (meals: ComposedMeal[], extra = {}) =>
  renderToStaticMarkup(createElement(CoachComposedCards, { meals, tz: "UTC", onAction: () => {}, ...extra }));

describe("nextChatState", () => {
  it("handles optimistic send, server replacement, and pending turn actions", () => {
    const sent = send("t1", "m1", "what should I eat");
    expect(sent.messages.at(-1)).toMatchObject({ id: "m1", role: "user", pending: true });
    expect(sent).toMatchObject({ typing: true, error: null });
    const done = turn(sent, { messages: [
      { id: "m1", role: "user", content: "hi", seq: 1 }, { id: "m2", role: "assistant", content: "eat rice", seq: 2 }] });
    expect(done.typing).toBe(false);
    expect(done.messages.map((m) => m.id)).toEqual(["m1", "m2"]);
    expect(done.messages.every((m) => !m.pending)).toBe(true);
    expect(turn(undefined, { actions: [moveAction] }).actions).toEqual([{ action: moveAction, status: "pending", messageId: "m2" }]);
  });

  it("keeps three composed cards separate, tracks original indices, and applies only the tapped card", () => {
    const done = turn(undefined, { toolsUsed: ["suggest_options"], composed: threeMeals() });
    expect(done.composed).toHaveLength(3);
    expect(cardsHtml(done.composed).match(/Log it/g)).toHaveLength(3);
    expect(cardsHtml(done.composed).match(/Save as recipe/g)).toHaveLength(3);
    const first = nextChatState(done, { type: "compose_action", action: { ...moveAction, actionId: "tap-1" },
      messageId: "m2", cardIndex: 1 });
    const second = nextChatState(first, { type: "compose_action", action: { ...moveAction, actionId: "tap-2" },
      messageId: "m2", cardIndex: 1 });
    expect(second.actions.map((e) => e.source)).toEqual([{ messageId: "m2", cardIndex: 1 }, { messageId: "m2", cardIndex: 2 }]);
    const applied = nextChatState(first, { type: "action_applied", actionId: "tap-1", token: {} as never });
    expect(applied.actions[0].status).toBe("applied");
    expect(applied.composed.map((m) => m.anchorProtein)).toEqual(["Protein 1", "Protein 3"]);
    expect(cardsHtml(applied.composed).match(/Log it/g)).toHaveLength(2);
    expect(cardsHtml(applied.composed).match(/Save as recipe/g)).toHaveLength(2);

    const tapped = nextChatState({ ...initialChatState("t1"), composed: [composedMeal] },
      { type: "compose_action", action: moveAction, messageId: "m-ideas" });
    const again = nextChatState(tapped, { type: "compose_action", action: moveAction, messageId: "m-ideas" });
    expect(again.actions).toEqual([{ action: moveAction, status: "pending", messageId: "m-ideas" }]);
    expect(again.composed).toEqual([composedMeal]);
    expect(nextPendingAction(again.actions)?.action.actionId).toBe("a1");

    const props = { tz: "UTC", onAction: () => {}, newId: () => "id", now: () => new Date(0) };
    expect(cardsHtml(turn(undefined, { toolsUsed: ["compose_meal"], composed: composedMeal }).composed, props))
      .toBe(renderToStaticMarkup(createElement(CoachComposedCard, { meal: composedMeal, ...props })));
  });

  it("tracks actions across applied, notices, failed, retry, undone, undoing, and restore", () => {
    const notices = ["Left out Brie: not verified."];
    const applied = nextChatState(turn(undefined, { actions: [moveAction] }),
      { type: "action_applied", actionId: "a1", token: moveToken, notices });
    expect(applied.actions[0]).toMatchObject({ status: "applied", token: moveToken, notices });
    expect(nextChatState(applied, { type: "action_applied", actionId: "a1", token: moveToken }).actions[0].notices).toBeUndefined();
    const failed = nextChatState(applied, { type: "action_failed", actionId: "a1", reason: "Undo did not save." });
    expect(failed.actions[0]).toMatchObject({ status: "failed", reason: "Undo did not save.", token: moveToken });
    expect(nextChatState(failed, { type: "action_retry", actionId: "a1" })).toBe(failed);
    const undone = nextChatState(applied, { type: "action_undone", actionId: "a1" });
    expect(undone.actions[0]).toMatchObject({ status: "undone" });
    expect(undone.actions[0].token).toBeUndefined();
    expect(nextChatState(applied, { type: "action_undo_started", actionId: "a1" }).actions[0])
      .toMatchObject({ status: "undoing", token: moveToken });
    const undoHtml = renderToStaticMarkup(createElement(CoachActionCard, {
      action: moveAction, status: "undoing", canUndo: true, onRetry: () => {}, onUndo: () => {} }));
    expect(undoHtml).toContain("Undoing…");
    expect(undoHtml).toContain("disabled");

    const rApplied = nextChatState(initialChatState("t1"), { type: "restore",
      messages: [{ id: "m2", role: "assistant", content: "Moved.", seq: 2 }],
      actions: [{ action: moveAction, status: "applied", token: moveToken, messageId: "m2" }] });
    expect(rApplied.actions).toEqual([{ action: moveAction, status: "applied", token: moveToken, messageId: "m2" }]);
    expect(nextPendingAction(rApplied.actions)).toBeUndefined();
    const rPending = nextChatState(initialChatState("t1"), { type: "restore", messages: [],
      actions: [{ action: moveAction, status: "pending", messageId: "m2" }] });
    expect(rPending.actions[0]).toMatchObject({ status: "failed" });
    expect(nextPendingAction(rPending.actions)).toBeUndefined();
  });

  it("handles 503 retry, lost network ID, 429 wait, ghost clearing, and offline transitions", () => {
    const failed503 = nextChatState(send("t1"),
      { type: "error", status: 503, code: "coach_unavailable", message: "down", messageId: "m1" });
    expect(failed503).toMatchObject({ retryable: true, pendingText: "hi", typing: false });
    expect(failed503.messages.find((m) => m.id === "m1")).toBeUndefined();
    expect(nextChatState(failed503, { type: "send", messageId: "m2", text: "hi" }).messages)
      .toMatchObject([{ id: "m2", pending: true }]);
    expect(nextChatState(send(null, "m1", "What did I pack?"),
      { type: "error", status: 0, code: "network", message: "Connection lost", messageId: "m1" }))
      .toMatchObject({ retryable: true, pendingMessageId: "m1", pendingText: "What did I pack?" });
    const limited = nextChatState(send("t1"),
      { type: "error", status: 429, code: "rate_limited", message: "slow", retryAfterSeconds: 600 });
    expect(limited.retryable).toBe(false);
    expect(limited.error).toContain("10 minutes");

    const offline = nextChatState(initialChatState("t1"), { type: "connection", online: false });
    expect(offline.composerDisabled).toBe(true);
    expect(COMPOSER_OFFLINE_COPY).toBe("JADOS needs a connection");
    expect(nextChatState(offline, { type: "connection", online: true })).toMatchObject({ composerDisabled: false, error: null });
    const err = nextChatState(offline,
      { type: "error", status: 503, code: "coach_unavailable", message: "The coach is unavailable." });
    expect(nextChatState(err, { type: "connection", online: true }))
      .toMatchObject({ composerDisabled: false, error: "The coach is unavailable.", retryable: true });
  });

  it("keeps a failed turn's retry and its wording when the signal drops after the failure", () => {
    const drop = (state: ChatState) => nextChatState(nextChatState(state, { type: "connection", online: false }), { type: "connection", online: true });
    const lost = { type: "error", status: 0, code: "network", message: "Connection lost", messageId: "m1" } as const;
    const failed = nextChatState(send(null, "m1", "Log my lunch"), lost);
    expect(nextChatState(failed, { type: "connection", online: false })).toEqual({ ...failed, composerDisabled: true });
    expect(drop(failed)).toEqual(failed);
    // The first try may have saved. A drop during the retry must not turn that into "Nothing was saved."
    const retrying = drop(nextChatState(failed, { type: "send", messageId: "m1", text: "Log my lunch" }));
    expect(retrying).toMatchObject({ typing: true, error: null });
    expect(nextChatState(retrying, { ...lost, status: 503, code: "coach_unavailable" }).errorCode).toBe("maybe_saved");
  });

  it("gates 'Log this' to drafted foods and renders accessible error and live status markup", () => {
    const riceCake: CoachSuggestion = { foodRefId: "food-rice-cake", name: "rice cake", grams: 20, reason: null, verdict: "allowed" };
    const chicken: CoachSuggestion = { foodRefId: "food-chicken", name: "grilled chicken", grams: 150, reason: null, verdict: "allowed" };
    const draft: CoachDraft = { draftId: "d1", slot: "meal-2", items: [
      { foodRefId: "food-chicken", name: "grilled chicken", grams: 150, catalogFoodRevisionId: null },
      { foodRefId: "food-rice", name: "white rice", grams: 100, catalogFoodRevisionId: null }] };
    expect(draftForSuggestion(chicken, draft)).toBe(draft);
    expect(draftForSuggestion(riceCake, draft)).toBeNull();
    const errHtml = renderToStaticMarkup(createElement(CoachErrorNotice,
      { message: "The coach is unavailable.", retryable: true, onRetry: () => {} }));
    expect(errHtml).toContain('role="alert"');
    expect(errHtml).toContain("The coach is unavailable.");
    expect(errHtml).toContain("Try again");
    const chatHtml = renderToStaticMarkup(createElement(CoachChat,
      { userId: "u1", threadId: null, onOpenDraft: () => {}, onThreadSaved: () => {} }));
    expect(chatHtml).toContain('role="status" aria-live="polite"');
    expect(chatHtml).toContain('role="region" aria-label="Conversation"');
    expect(chatHtml.match(/aria-live=/g)).toHaveLength(1);
  });
});

describe("chat-state localDate", () => {
  useTz("America/Denver");
  const EVENING = new Date("2026-10-06T01:30:00.000Z");
  it.each([["America/Denver", "2026-10-05"], ["UTC", "2026-10-06"], ["Not/AZone", "2026-10-05"]])(
    "reads %s as %s", (tz, expected) => { expect(localDate(tz, EVENING)).toBe(expected); });
});
