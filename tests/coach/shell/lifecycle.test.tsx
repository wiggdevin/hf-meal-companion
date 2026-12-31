// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ShellComposedCards from "@/components/coach/ShellComposedCards";
import { COACH_DOCK_STATE_EVENT, type DockComposerState } from "@/components/coach/use-dock-composer-state";
import type { CoachAction } from "@/lib/coach/actions";
import type { CoachAttachment } from "@/lib/coach/attachments";
import { CoachError, type CachedMessage } from "@/lib/coach-client";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { CoachMessageView } from "@/lib/coach/message-view";
import { HISTORY_PAGE_SIZE } from "@/lib/coach/thread-history";
import type { CoachTurnResponse } from "@/lib/coach/types";
import type { FoodIdeasBlockV1, LogDraftBlockV1 } from "@/lib/coach/ui-blocks";
import { loadStore, saveStore } from "@/lib/store";
import { barcodeResponse, captureProposal } from "@/tests/coach/editors/fixtures";
import { composedMeal, FIRST, savedMessage, SECOND } from "../fixtures/composed-cards";
import {
  bindTestAccount, btn, deferred, findBtn, findTap, findTxt, makeMessages, makePage, makeTurn,
  noBtn, noTxt, renderShell, resetFns, sendViaDock, setScrollGeometry, SHELL_THREAD, tap, txt,
} from "./_w4c3_shell_harness";
const mocks = vi.hoisted(() => ({
  fetchOlder: vi.fn(), getThread: vi.fn(), postTurn: vi.fn(), postAttachmentTurn: vi.fn(),
  writeCache: vi.fn(), applyCoachAction: vi.fn(), undoCoachAction: vi.fn(), listCoachUndos: vi.fn(),
  cache: { messages: [] as unknown[], actions: [] as unknown[] },
}));
vi.mock("@/lib/coach-client", async (o) => ({ ...await o<typeof import("@/lib/coach-client")>(),
  fetchOlder: mocks.fetchOlder, getThread: mocks.getThread, postTurn: mocks.postTurn,
  postAttachmentTurn: mocks.postAttachmentTurn, readCache: () => mocks.cache, writeCache: mocks.writeCache }));
vi.mock("@/lib/coach/apply-client", async (o) => ({ ...await o<typeof import("@/lib/coach/apply-client")>(),
  applyCoachAction: mocks.applyCoachAction, undoCoachAction: mocks.undoCoachAction }));
vi.mock("@/lib/coach/undo-client", async (o) => ({ ...await o<typeof import("@/lib/coach/undo-client")>(),
  listCoachUndos: mocks.listCoachUndos }));
const [SLOW, UUID_10, UUID_11] = [{ timeout: 3000 }, "3f1b1a2c-0000-4000-8000-000000000010",
  "3f1b1a2c-0000-4000-8000-000000000011"];
const mediaPath = "media/3f1b1a2c-0000-4000-8000-000000000001/3f1b1a2c-0000-4000-8000-000000000002.jpg";
const photo: CoachAttachment = { kind: "capture", v: 1, method: "photo", mediaPath, localDate: "2026-09-19" };
const t = (messages: CoachTurnResponse["messages"], over: Partial<CoachTurnResponse> = {}) => makeTurn({ messages, ...over });
const p = (messages: CachedMessage[], id = "thread-1") => makePage(messages, { id });
const dockStates = () => {
  const seen: DockComposerState[] = [];
  const rx = (e: Event) => seen.push((e as CustomEvent<DockComposerState>).detail);
  window.addEventListener(COACH_DOCK_STATE_EVENT, rx);
  return { seen, stop: () => window.removeEventListener(COACH_DOCK_STATE_EVENT, rx) };
};
const m = (id: string, role: "user" | "assistant", content: string, seq: number, extra = {}) =>
  ({ id, role, content, seq, ...extra });
const stubVibrate = () => {
  const v = vi.fn(() => true); Object.defineProperty(window.navigator, "vibrate", { configurable: true, value: v }); return v;
};
const applyCalls = () => mocks.applyCoachAction.mock.calls;
const uuid = () => vi.spyOn(crypto, "randomUUID").mockReturnValue(UUID_10);
const waitApplied = (n = 1) => waitFor(() => expect(mocks.applyCoachAction).toHaveBeenCalledTimes(n));
const openReview = (onThreadOpened?: (id: string, c: boolean, k?: string) => void) =>
  renderShell({ userId: "u", threadId: "review-1", onThreadOpened });
beforeEach(() => { mocks.cache = { messages: [], actions: [] }; mocks.listCoachUndos.mockResolvedValue([]); });
afterEach(() => {
  cleanup(); vi.restoreAllMocks();
  resetFns(mocks.fetchOlder, mocks.getThread, mocks.postTurn, mocks.postAttachmentTurn,
    mocks.writeCache, mocks.applyCoachAction, mocks.undoCoachAction, mocks.listCoachUndos);
});
describe("coach screen: gated actions need a Confirm tap", () => {
  const peanut = { name: "Peanuts, roasted", foodRefId: "11111111-1111-4111-8111-111111111111",
    catalogFoodRevisionId: 1, kcalPer100g: 585, proteinPer100g: 24, carbsPer100g: 21, fatPer100g: 50 };
  const GATED = [
    { actionId: "g1", kind: "remove_from_avoid", flagged: [], verdict: "blocked", ...peanut },
    { actionId: "g2", kind: "add_to_eats", flagged: ["Peanuts, roasted"], verdict: "blocked", ...peanut },
    { actionId: "g3", kind: "add_to_eats", flagged: [], verdict: "unverified", ...peanut },
    { actionId: "g4", kind: "set_targets", dayType: "both", kcal: 2000, proteinG: 140, flagged: [] },
    { actionId: "g5", kind: "update_profile", goal: "lose_fat", activityLevel: "very_active", weightKg: 70, flagged: [] },
    { actionId: "g6", kind: "set_slot_meal", from: "2026-12-08", through: "2026-12-18", weekdays: [5, 1], slot: "meal-1", title: "Eggs", flagged: [],
      dates: ["2026-12-11", "2026-12-14", "2026-12-18"], items: [{ ...peanut, name: "Eggs", grams: 100, verdict: "allowed" }] },
  ] as CoachAction[];
  const AUTO = [
    { actionId: "a1", kind: "move_slot", date: "2026-12-08", slot: "meal-3", time: "19:30", flagged: [] },
    { actionId: "a2", kind: "set_slot_meal", date: "2026-12-08", dates: ["2026-12-08"], slot: "meal-1", title: "Eggs", items: [], flagged: [] },
    { actionId: "a3", kind: "update_profile", weightKg: 50, trainingWeekdays: [1, 3], flagged: [] },
    { actionId: "a4", kind: "delete_entry", entryId: "e1", what: "breakfast", flagged: [] },
  ] as CoachAction[];
  const askAct = (a: CoachAction) => {
    mocks.postTurn.mockResolvedValue(t([m("assistant-2", "assistant", "Here is the change.", 2)], { actions: [a] }));
    renderShell({ ask: "go", clickAsk: true });
  };
  const pause = () => new Promise((r) => setTimeout(r, 20));
  beforeEach(() => { bindTestAccount(); mocks.applyCoachAction.mockResolvedValue({ status: "applied", token: { kind: "x" } }); });
  it.each(GATED.map((a) => [a.kind, a] as const))("%s waits for Confirm and applies once", async (_k, action) => {
    askAct(action); const confirm = await findBtn("Confirm"); txt("Nothing has changed yet.");
    await pause(); expect(mocks.applyCoachAction).not.toHaveBeenCalled();
    fireEvent.click(confirm); fireEvent.click(confirm); await findTxt("Done");
    expect(mocks.applyCoachAction).toHaveBeenCalledOnce();
    expect(applyCalls()[0][0].actionId).toBe(action.actionId);
    expect(applyCalls()[0][1]).toMatchObject({ confirmed: true }); noBtn("Confirm");
  });
  it.each(GATED.map((a) => [a.kind, a] as const))("%s dismissed is never applied", async (_k, action) => {
    askAct(action); await findTap("Dismiss"); await findTxt("Dismissed"); await pause();
    expect(mocks.applyCoachAction).not.toHaveBeenCalled(); noBtn("Confirm");
  });
  it("a proposal says what Confirm would take away", async () => {
    askAct(GATED[1]); await findBtn("Confirm");
    txt("Adding Peanuts, roasted to your Favored list");
    txt("Peanuts, roasted is on your Avoid list. Confirming takes it off.");
  });
  it("a proposal for the targets shows the ones that count now", async () => {
    const macros = (kcal: number) => ({ kcal, protein: 130.4, carbs: 200, fat: 60 });
    saveStore({ ...loadStore(), settings: { ...loadStore().settings, activeTargetProfile: { training: macros(2300), rest: macros(2100) } } });
    askAct(GATED[3]); await findBtn("Confirm"); txt("Both days 2,000 kcal · 140 g protein");
    txt("Now: training day 2,300 kcal, 130 g protein; rest day 2,100 kcal, 130 g protein.");
  });
  it("a proposal for a new goal says what it does to the targets, and what else it saves", async () => {
    askAct(GATED[4]); await findBtn("Confirm"); txt("Goal: fat loss · Activity: very active");
    txt("Your calorie and macro targets are worked out again from this."); txt("It also saves your weight.");
  });
  it("a proposal for several days names the meal and the days", async () => {
    askAct(GATED[5]); await findBtn("Confirm"); txt("Meal 1 on 3 days: Eggs"); txt("Fri, Dec 11 · Mon, Dec 14 · Fri, Dec 18");
    txt("It takes the place of what is planned there."); txt("Eggs · 100 g");
  });
  it.each(AUTO.map((a) => [a.kind, a] as const))("%s applies without a tap", async (_k, action) => {
    askAct(action); await waitApplied(); expect(applyCalls()[0][1].confirmed).toBeUndefined(); noBtn("Confirm");
  });
  it("tells an action which logs the same answer deleted, also on a later try, and no other deletion", async () => {
    const [move, , , gone] = AUTO, token = { kind: "delete_entry", date: "2026-12-08" }, applied = { status: "applied", token };
    mocks.applyCoachAction.mockResolvedValueOnce(applied).mockResolvedValueOnce({ status: "failed", reason: "No." }).mockResolvedValueOnce(applied);
    mocks.postTurn.mockResolvedValue(t([m("assistant-2", "assistant", "Here is the change.", 2)], { actions: [gone, move] }));
    renderShell({ ask: "go", clickAsk: true }); await findTap("Retry"); await waitApplied(3);
    expect(applyCalls().map(([a, ctx]) => [a.actionId, ctx.deleted])).toEqual([["a4", []], ["a1", [token]], ["a1", [token]]]);
    mocks.postTurn.mockResolvedValue(t([m("assistant-4", "assistant", "Moved.", 4)], { actions: [{ ...move, actionId: "a9" }] }));
    sendViaDock("again"); await waitApplied(4); expect(applyCalls()[3][1].deleted).toEqual([]);
  });
  it("an apply finding the food on Avoid now asks instead of failing", async () => {
    mocks.applyCoachAction.mockResolvedValueOnce({ status: "failed", askConfirm: true,
      reason: "Peanuts, roasted is on your Avoid list now." });
    askAct({ ...GATED[1], actionId: "late", verdict: "allowed", flagged: [] } as CoachAction);
    const confirm = await findBtn("Confirm"); txt("Peanuts, roasted is on your Avoid list now.");
    fireEvent.click(confirm); await findTxt("Done");
    expect(mocks.applyCoachAction).toHaveBeenCalledTimes(2);
    expect(applyCalls()[1][1]).toMatchObject({ confirmed: true });
  });
});
describe("coach shell attachment state", () => {
  const barcode: CoachAttachment = { kind: "barcode", v: 1, gtin14: barcodeResponse.gtin14,
    foodRefId: barcodeResponse.match.foodRefId, revisionId: String(barcodeResponse.match.revisionId),
    localDate: "2026-09-19", scannedAt: "2026-09-19T16:00:00.000Z" };
  const draft = (id: string, source: "capture" | "barcode", data: unknown, extra = {}) => ({
    kind: "log_draft" as const, v: 1 as const, id, source, localDate: "2026-09-19",
    draft: data, policy: { blocked: false }, status: "pending" as const, ...extra,
  }) as LogDraftBlockV1;
  const block = draft("photo-block", "capture", captureProposal, { method: "photo" });
  const photoShell = (extras: boolean | { commitCapture: unknown; deleteEntry: (d: string, id: string) => Promise<void> } = false) =>
    renderShell({ attach: { attachment: photo, label: "Sent a photo" }, extras });
  const expectCached = (last: boolean, blockObj: Record<string, unknown>) => waitFor(() =>
    expect(mocks.writeCache)[last ? "toHaveBeenLastCalledWith" : "toHaveBeenCalledWith"](
      expect.objectContaining({ userId: "user-1" }), SHELL_THREAD,
      expect.objectContaining({ messages: expect.arrayContaining([
        expect.objectContaining({ blocks: [expect.objectContaining(blockObj)] })]) })));
  beforeEach(() => bindTestAccount());
  it("keeps the barcode user row when the assistant-only reply renders its log draft", async () => {
    mocks.postAttachmentTurn.mockResolvedValue(t([m("a2", "assistant", "Check it", 2,
      { blocks: [draft("barcode-block", "barcode", barcodeResponse)] })])); uuid();
    renderShell({ attach: { attachment: barcode, label: "Scanned Plain rice crackers", button: "Scan" }, extras: true });
    tap("Scan"); await findBtn("Log it"); txt("Scanned Plain rice crackers");
    expect(mocks.postAttachmentTurn).toHaveBeenCalledOnce();
  });
  it("says no food on the phone's saved copy is fine until the server answers, then what the server says", async () => {
    const saved = (policy: unknown, blocked = false) => m("a2", "assistant", "Check it", 2, { blocks: [draft("barcode-block", "barcode",
      { ...barcodeResponse, match: { ...barcodeResponse.match, policy } }, { policy: { blocked } })] }) as CachedMessage;
    const open = async (policy: unknown, blocked = false) => {
      const answer = deferred<unknown>(), fine = saved({ verdict: "allowed" });
      mocks.cache = { messages: [fine], actions: [] }; mocks.getThread.mockReturnValue(answer.promise);
      cleanup(); renderShell({ threadId: SHELL_THREAD, extras: true });
      await findTxt("Not verified — check the pack"); expect(fine).toEqual(saved({ verdict: "allowed" }));
      await act(async () => answer.resolve(p([saved(policy, blocked)], SHELL_THREAD)));
    };
    await open({ verdict: "allowed" }); await waitFor(() => noTxt("Not verified — check the pack"));
    await open({ verdict: "blocked", reason: "allergen:peanut" }); await findTxt(/peanut/i); noTxt("Not verified — check the pack");
  });
  it("keeps a photo on the user row and reruns the same media path once as label", async () => {
    const [first, second] = [deferred<CoachTurnResponse>(), deferred<CoachTurnResponse>()];
    mocks.postAttachmentTurn.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(UUID_10).mockReturnValueOnce(UUID_11);
    photoShell(true); tap("Attach photo");
    await act(async () => first.resolve(t([m("assistant-2", "assistant", "Check it", 2, { blocks: [block] })])));
    tap("This was a nutrition label"); await waitFor(() => expect(mocks.postAttachmentTurn).toHaveBeenCalledTimes(2));
    expect(mocks.postAttachmentTurn.mock.calls[1][0]).toMatchObject({
      messageId: UUID_11, attachment: { kind: "capture", method: "label", mediaPath } });
    await act(async () => second.resolve(t([m("assistant-4", "assistant", "Label ready", 4,
      { blocks: [{ ...block, id: "label-block", method: "label" }] })])));
    noBtn("This was a nutrition label");
  });
  it("persists live card status and entry ids through committed then dismissed", async () => {
    mocks.postAttachmentTurn.mockResolvedValue(t([m("assistant-2", "assistant", "Check it", 2, { blocks: [block] })])); uuid();
    const commitCapture = vi.fn().mockResolvedValue({ entryIds: ["entry-1"], summary: "Chicken" });
    const deleteEntry = vi.fn().mockResolvedValue(undefined);
    photoShell({ commitCapture, deleteEntry }); tap("Attach photo");
    await findTap("Log it"); await findTxt("Logged");
    await expectCached(false, { id: "photo-block", status: "committed", entryIds: ["entry-1"] });
    tap("Undo"); await findTxt("Dismissed"); expect(deleteEntry).toHaveBeenCalledWith("2026-09-19", "entry-1");
    await expectCached(true, { id: "photo-block", status: "dismissed" });
  });
  it("retries a 503 attachment failure with the same message id and attachment", async () => {
    mocks.postAttachmentTurn.mockRejectedValueOnce(new CoachError(503, "timeout", "Try again."))
      .mockResolvedValueOnce(makeTurn()); uuid();
    photoShell(); tap("Attach photo"); const retry = await findBtn("Try again");
    expect(screen.getAllByText("Sent a photo")).toHaveLength(1); fireEvent.click(retry);
    await waitFor(() => expect(mocks.postAttachmentTurn).toHaveBeenCalledTimes(2));
    expect(screen.getAllByText("Sent a photo")).toHaveLength(1);
    expect(mocks.postAttachmentTurn.mock.calls[1][0]).toEqual(mocks.postAttachmentTurn.mock.calls[0][0]);
    expect(mocks.postTurn).not.toHaveBeenCalled();
  });
  it("retries the newest failed text turn rather than an older failed attachment", async () => {
    mocks.postTurn.mockResolvedValueOnce(t([m("u1", "user", "Hello", 1), m("a2", "assistant", "Hi", 2)]))
      .mockRejectedValueOnce(new CoachError(503, "timeout", "Try again.")).mockReturnValueOnce(new Promise(() => {}));
    mocks.postAttachmentTurn.mockRejectedValueOnce(new CoachError(503, "timeout", "Try again."));
    photoShell(); sendViaDock("Hello"); await findTxt("Hi"); tap("Attach photo"); await findBtn("Try again");
    sendViaDock("Tell me more"); await findTap("Try again");
    await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(3));
    expect(mocks.postAttachmentTurn).toHaveBeenCalledTimes(1);
    expect(mocks.postTurn.mock.calls[2][0].messageId).toBe(mocks.postTurn.mock.calls[1][0].messageId);
  });
  it("uses the attachment error status and retry delay", async () => {
    mocks.postAttachmentTurn.mockRejectedValue(new CoachError(429, "rate_limited", "Raw error", 120)); uuid();
    photoShell(); tap("Attach photo");
    await findTxt("That is enough turns with JADOS for now. Try again in about 2 minutes.");
  });
});
describe("a composed card in the chat", () => {
  const [rice, eggs] = [composedMeal("Rice bowl"), composedMeal("Egg wrap")];
  const live = async (message: CoachMessageView, composed: ComposedMeal[], extras = true) => {
    cleanup(); mocks.postTurn.mockResolvedValue(t([message], { composed }));
    renderShell({ ask: "ideas", extras, clickAsk: true }); await screen.findAllByRole("button", { name: "Log it" });
  };
  const reopened = async (message: CoachMessageView) => {
    cleanup(); mocks.getThread.mockResolvedValue(makePage([message], { id: SHELL_THREAD }));
    renderShell({ threadId: SHELL_THREAD, extras: true }); await screen.findAllByRole("button", { name: "Log it" });
  };
  const apply = mocks.applyCoachAction;
  const tapCard = async (name: string, idx = 0) => {
    const n = apply.mock.calls.length;
    fireEvent.click(screen.getAllByRole("button", { name })[idx]); await waitApplied(n + 1);
    return (apply.mock.lastCall![0] as CoachAction).actionId;
  };
  beforeEach(() => { bindTestAccount(); apply.mockReset().mockResolvedValue({ status: "applied", token: { kind: "log_meal" } }); });
  const expectBoth = (sel: string) => screen.getAllByRole("button", { name: sel });
  it("asks for the same action after reload, and under vs inside the transcript", async () => {
    const both = savedMessage(FIRST, [rice, eggs], [rice, eggs]);
    await live(both, [rice, eggs]); const first = await tapCard("Log it", 1);
    await reopened(both); expect(await tapCard("Log it", 1)).toBe(first);
    const mixed = savedMessage(FIRST, [eggs, rice], [rice]);
    await live(mixed, [eggs, rice], false); const under = await tapCard("Log it", 1);
    await reopened(mixed); expect(await tapCard("Log it")).toBe(under);
  });
  it("JG-012: gives one meal offered for two slots two actions, in transcript and under it", async () => {
    const twice = [rice, { ...rice, slot: "meal-3" }];
    await live(savedMessage(FIRST, twice, twice), twice); expect(await tapCard("Log it")).not.toBe(await tapCard("Log it"));
    await live(savedMessage(SECOND, twice, twice), twice);
    expect(await tapCard("Save as recipe")).not.toBe(await tapCard("Save as recipe"));
    await live(savedMessage(FIRST, twice, [twice[1]]), twice); expect(expectBoth("Log it")).toHaveLength(2);
  });
  it("gives two messages, split cards, and sequential buttons distinct actions", async () => {
    await live(savedMessage(FIRST, [rice], [rice]), [rice]); const a = await tapCard("Log it");
    await live(savedMessage(SECOND, [rice], [rice]), [rice]); expect(await tapCard("Log it")).not.toBe(a);
    await live(savedMessage(FIRST, [rice]), [rice]); const f = await tapCard("Log it");
    await live(savedMessage(SECOND, [rice]), [rice]); expect(await tapCard("Log it")).not.toBe(f);
    await live(savedMessage(FIRST, [eggs, rice], [rice]), [eggs, rice]);
    expect(await tapCard("Log it")).not.toBe(await tapCard("Log it"));
    const message = savedMessage(FIRST, [rice, eggs]);
    await live(message, [rice, eggs]); const ids = [await tapCard("Log it"), await tapCard("Log it")];
    await live(message, [rice, eggs]); ids.push(await tapCard("Put it in Meal 2"));
    expect(new Set(ids).size).toBe(3);
  });
  it("never names a card after an older message when its own was not saved", () => {
    const actions: CoachAction[] = [];
    render(<ShellComposedCards composed={[{ ...rice, sourceMessageId: null, sourceIndex: 0 }]}
      messages={[{ ...savedMessage(FIRST, []), role: "assistant" as const }]} blocksShown tz="UTC"
      onAction={(a) => actions.push(a)} />);
    tap("Log it"); expect(actions[0].actionId).not.toContain(FIRST);
  });
});
describe("food ideas through the coach action ledger", () => {
  const idea = composedMeal("Rice bowl");
  const ideas: FoodIdeasBlockV1 = { kind: "food_ideas", v: 1, id: "ideas-1", ideas: [{
    wish: "Rice bowl", slot: "meal-2", items: [{ ...idea.items[0], foodRefId: "11111111-1111-4111-8111-111111111111" }],
    totals: idea.totals, target: idea.target, flagged: [], fitsTarget: true }] };
  const askIdeas = () => { renderShell({ ask: "ideas", extras: true, clickAsk: true }); return findBtn("Log it"); };
  beforeEach(() => {
    bindTestAccount();
    mocks.postTurn.mockResolvedValue(t([m("assistant-2", "assistant", "Some ideas", 2, { blocks: [ideas] })]));
  });
  it("applies for opened account (JG-003), dedupes double-tap with Undo, and retries failures", async () => {
    mocks.applyCoachAction.mockResolvedValueOnce({ status: "failed", reason: "no" });
    const log1 = await askIdeas(); bindTestAccount("user-2"); fireEvent.click(log1); await waitApplied();
    expect(applyCalls()[0][1]).toMatchObject({ owner: "user-1" }); cleanup(); bindTestAccount(); mocks.applyCoachAction.mockReset();
    const token = { kind: "log_meal" } as never;
    mocks.applyCoachAction.mockResolvedValueOnce({ status: "applied", token }); mocks.undoCoachAction.mockResolvedValueOnce(undefined);
    const log2 = await askIdeas(); fireEvent.click(log2); fireEvent.click(log2);
    const undo = await findBtn("Undo"); expect(mocks.applyCoachAction).toHaveBeenCalledOnce();
    const [action] = applyCalls()[0]; expect(action).toMatchObject({ kind: "log_meal", slot: "snack" }); noBtn("Log it");
    fireEvent.click(undo); await findTxt("Undone");
    expect(mocks.undoCoachAction).toHaveBeenCalledWith(action.actionId, token, expect.anything());
    cleanup(); mocks.applyCoachAction.mockReset();
    mocks.applyCoachAction.mockResolvedValue({ status: "failed", reason: "That meal did not save." });
    fireEvent.click(await askIdeas()); await findTxt("That meal did not save."); await findTap("Retry");
    await waitApplied(2); expect(applyCalls()[1][0].actionId).toBe(applyCalls()[0][0].actionId);
  });
});
describe("coach shell lifecycle", () => {
  beforeEach(() => { mocks.cache = { messages: [m("cached-1", "assistant", "Cached", 1)], actions: [] }; });
  it("sends a dock query and confirms success via glow/vibrate only after acceptance", async () => {
    const vibrate = stubVibrate(); const replied = deferred<CoachTurnResponse>();
    mocks.postTurn.mockReturnValue(replied.promise); uuid();
    const states = dockStates(); renderShell(); sendViaDock("Hello");
    await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(1));
    expect(mocks.postTurn.mock.calls[0][0]).toMatchObject({ threadId: null, messageId: UUID_10, text: "Hello" });
    expect(states.seen.at(-1)?.sendFeedbackState).toBe("pending"); expect(vibrate).not.toHaveBeenCalled();
    await act(async () => replied.resolve(t([m(UUID_10, "user", "Hello", 1), m("a2", "assistant", "Hi", 2)],
      { threadId: "thread-1" })));
    expect(states.seen.at(-1)?.sendFeedbackState).toBe("success"); expect(vibrate).toHaveBeenCalledTimes(1); states.stop();
  });
  it("follows the bottom through open, restore, a dock send, and the reply", async () => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(600);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
    const restored = deferred<Awaited<ReturnType<typeof import("@/lib/coach-client")["getThread"]>>>();
    const replied = deferred<CoachTurnResponse>();
    mocks.getThread.mockReturnValue(restored.promise); mocks.postTurn.mockReturnValue(replied.promise); uuid();
    const dock = dockStates(); const view = renderShell({ threadId: "thread-1" });
    expect(mocks.getThread).toHaveBeenCalledWith("thread-1", { limit: HISTORY_PAGE_SIZE });
    expect(dock.seen.at(-1)?.expression).toBe("idle");
    const scroller = view.getByLabelText("Conversation"); expect(scroller.scrollTop).toBe(600); scroller.scrollTop = 250;
    await act(async () => restored.resolve(p([m("server-1", "assistant", "Restored", 1)])));
    expect(scroller.scrollTop).toBe(600); expect(dock.seen.at(-1)?.expression).toBe("idle");
    scroller.scrollTop = 250; sendViaDock("Hello");
    expect(dock.seen.at(-1)?.expression).toBe("think"); txt("Thinking…"); expect(scroller.scrollTop).toBe(600);
    scroller.scrollTop = 270;
    await act(async () => replied.resolve(t([m("u2", "user", "Hello", 2), m("a3", "assistant", "Hi", 3)],
      { threadId: "thread-1" })));
    txt("Hi"); expect(dock.seen.at(-1)?.expression).toBe("done");
    await waitFor(() => expect(dock.seen.at(-1)?.expression).toBe("idle"), SLOW);
    dock.stop(); expect(scroller.scrollTop).toBe(600);
  });
  it("renders toolbar and message extras without remounting toolbar for an attachment turn", async () => {
    const replied = deferred<CoachTurnResponse>(); mocks.postAttachmentTurn.mockReturnValue(replied.promise); uuid();
    renderShell({ attach: { attachment: photo, label: "Photo attached" }, renderExtras: (x) => <span>Extra for {x.id}</span> });
    const toolbar = btn("Attach photo"); fireEvent.click(toolbar);
    txt("Photo attached"); txt(`Extra for ${UUID_10}`); expect(btn("Attach photo")).toBe(toolbar);
    await act(async () => replied.resolve(t([m("a2", "assistant", "I found it.", 2)], { threadId: "thread-1" })));
    txt("Extra for a2"); expect(btn("Attach photo")).toBe(toolbar);
  });
  it("shows a retry row when older history fails and retries from it", async () => {
    mocks.getThread.mockResolvedValue(p(makeMessages(51, 50)));
    mocks.fetchOlder.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(p([]));
    const view = renderShell({ threadId: "thread-1" });
    const scroller = await view.findByLabelText("Conversation"); await findTxt("Message 100");
    fireEvent.scroll(scroller); const alert = await view.findByRole("alert");
    expect(mocks.fetchOlder).toHaveBeenNthCalledWith(1, "thread-1", 51, HISTORY_PAGE_SIZE);
    expect(alert.textContent).toContain("Couldn’t load earlier messages.");
    expect(alert.compareDocumentPosition(screen.getByText("Message 51")) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    tap("Retry"); await waitFor(() => expect(mocks.fetchOlder).toHaveBeenCalledTimes(2));
    noTxt("Couldn’t load earlier messages.");
  });
  it("preserves reader through an in-flight reply and keeps loading full older pages", async () => {
    mocks.getThread.mockResolvedValue(p(makeMessages(101, 50)));
    type Page = Awaited<ReturnType<typeof import("@/lib/coach-client")["fetchOlder"]>>;
    const [p1, p2, r1, r2] = [deferred<Page>(), deferred<Page>(), deferred<CoachTurnResponse>(), deferred<CoachTurnResponse>()];
    mocks.fetchOlder.mockReturnValueOnce(p1.promise).mockReturnValueOnce(p2.promise);
    mocks.postTurn.mockReturnValueOnce(r1.promise).mockReturnValueOnce(r2.promise);
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce("3f1b1a2c-0000-4000-8000-000000000020")
      .mockReturnValueOnce("3f1b1a2c-0000-4000-8000-000000000023");
    const view = renderShell({ threadId: "thread-1" });
    const scroller = await view.findByLabelText("Conversation");
    const g = setScrollGeometry(scroller, { scrollHeight: 300, clientHeight: 200, scrollTop: 100 });
    await findTxt("Message 150"); fireEvent.scroll(scroller); fireEvent.scroll(scroller);
    expect(mocks.fetchOlder).toHaveBeenCalledTimes(1); sendViaDock("While loading"); expect(g.top()).toBe(100); g.setHeight(320);
    await act(async () => r1.resolve(t([m("3f1b1a2c-0000-4000-8000-000000000020", "user", "While loading", 151),
      m("a152", "assistant", "Still here", 152)], { threadId: "thread-1" })));
    expect(g.top()).toBe(100); g.setHeight(370); await act(async () => p1.resolve(p(makeMessages(51, 50))));
    await waitFor(() => expect(mocks.fetchOlder).toHaveBeenCalledTimes(2));
    expect(mocks.fetchOlder).toHaveBeenNthCalledWith(2, "thread-1", 51, HISTORY_PAGE_SIZE);
    g.setHeight(380); await act(async () => p2.resolve(p(makeMessages(50, 1))));
    await findTxt("Message 50"); expect(mocks.fetchOlder).toHaveBeenCalledTimes(2);
    g.setTop(180); fireEvent.scroll(scroller); sendViaDock("Pinned now"); expect(g.top()).toBe(380); g.setHeight(400);
    await act(async () => r2.resolve(t([m("3f1b1a2c-0000-4000-8000-000000000023", "user", "Pinned now", 153),
      m("a154", "assistant", "At the bottom", 154)], { threadId: "thread-1" })));
    expect(g.top()).toBe(400);
  });
  it("shows honest network error on restore thread and keeps failed dock send flat/silent", async () => {
    mocks.getThread.mockResolvedValue(p([])); mocks.postTurn.mockRejectedValue(new TypeError("Failed to fetch")); uuid();
    renderShell({ threadId: "thread-1" }); await waitFor(() => noTxt("Loading saved messages…"), SLOW);
    sendViaDock("Hello"); expect(await screen.findByText(/No connection to JADOS/, {}, SLOW)).not.toBeNull(); cleanup();
    const vibrate = stubVibrate(); const view = renderShell(); sendViaDock("Hello");
    await findTxt("Could not confirm this message was sent. No connection to JADOS.");
    expect(view.getAllByRole("alert")).toHaveLength(1); txt(/This reply may have saved/);
    expect(view.container.querySelector('[data-feedback-state="failed"]')).toBeNull(); expect(vibrate).not.toHaveBeenCalled();
  });
  it("keeps the first screen without a connection, with its questions off until it is back", async () => {
    const online = vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false); renderShell();
    const tiles = () => [...document.querySelectorAll<HTMLButtonElement>(".gen-tile")].map((tile) => tile.disabled);
    await waitFor(() => expect(tiles()).toEqual([true, true, true, false]));
    online.mockReturnValue(true); act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => expect(tiles()).toEqual([false, false, false, false]));
  });
  it("keeps Try again through a signal drop, so an unconfirmed first message is never sent twice as new", async () => {
    mocks.postTurn.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(t([]));
    const online = vi.spyOn(window.navigator, "onLine", "get"); renderShell(); sendViaDock("Log my lunch"); await findBtn("Try again");
    for (const up of [false, true]) { online.mockReturnValue(up); act(() => { window.dispatchEvent(new Event(up ? "online" : "offline")); }); }
    sendViaDock("Log my lunch"); expect(mocks.postTurn).toHaveBeenCalledTimes(1);
    tap("Try again"); await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(2));
    const [first, second] = mocks.postTurn.mock.calls.map((c) => c[0] as { messageId: string; text: string });
    expect(second).toMatchObject({ messageId: first.messageId, text: "Log my lunch" });
  });
});
describe("the opening read (thread-opened)", () => {
  const page = makePage([m("m-1", "assistant", "Your week", 1)],
    { id: "review-1", title: "Weekly review", kind: "weekly_review", cleared: true });
  it.each([["success", true, "weekly_review"], ["uncleared", false, "weekly_review"],
    ["failed after unmount", false, undefined]] as const)("reports %s read", async (mode, cleared, kind) => {
      const read = deferred<typeof page>(); mocks.getThread.mockReturnValue(read.promise);
      const opened = vi.fn(); const view = openReview(opened); expect(opened).not.toHaveBeenCalled();
      if (mode === "failed after unmount") {
        view.unmount(); await act(async () => read.reject(new CoachError(503, "timeout", "No answer.")));
        expect(opened).toHaveBeenCalledWith("review-1", false);
      } else {
        await act(async () => read.resolve({ ...page, cleared })); expect(opened).toHaveBeenCalledWith("review-1", cleared, kind);
      }
    });
  it("blocks sends until read completes, then sends a reply in a weekly review", async () => {
    mocks.getThread.mockReturnValueOnce(new Promise(() => {}));
    openReview(); sendViaDock("Hi"); expect(mocks.postTurn).not.toHaveBeenCalled(); cleanup();
    mocks.getThread.mockResolvedValue(page); mocks.postTurn.mockReturnValue(new Promise(() => {}));
    openReview(); await act(async () => { await Promise.resolve(); });
    sendViaDock("How was my week?"); await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(1));
    expect(mocks.postTurn.mock.calls[0][0]).toMatchObject({ threadId: "review-1", text: "How was my week?" });
  });
});
