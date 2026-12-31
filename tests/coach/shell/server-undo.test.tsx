// @vitest-environment jsdom
/** Server-held undo records, action notices through CoachShell, and U1 cross-device legacy record. */
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withServerUndos } from "@/components/coach/server-undo";
import { writeStoredTasteChips } from "@/components/coach/taste-chips-storage";
import type { CoachAction } from "@/lib/coach/actions";
import { USED_BEFORE } from "@/lib/coach/apply-shared";
import type { ChatAction, ChatMessage } from "@/lib/coach/chat-state";
import type { CoachUndoView } from "@/lib/coach/undo-client";
import { listUndos } from "@/lib/server/coach-undo";
import { composedMeal } from "../fixtures/composed-cards";
import {
  actTap, findTap, findTxt, makePage, noBtn, noTxt, renderShell, resetFns, txt, UNDO_MESSAGE, UNDO_THREAD,
} from "./_w4c3_shell_harness";
const mocks = vi.hoisted(() => ({
  account: { userId: "user-1", epoch: 1 }, cache: { messages: [] as unknown[], actions: [] as unknown[] },
  getThread: vi.fn(), listCoachUndos: vi.fn(), undoCoachAction: vi.fn(), applyCoachAction: vi.fn(), undoTasteChips: vi.fn(),
}));
vi.mock("@/lib/device/account", async (o) => ({
  ...await o<typeof import("@/lib/device/account")>(), currentAccountOrNull: () => mocks.account, isCurrent: () => true }));
vi.mock("@/lib/coach-client", async (o) => ({ ...await o<typeof import("@/lib/coach-client")>(),
  getThread: mocks.getThread, readCache: () => mocks.cache, writeCache: vi.fn() }));
vi.mock("@/lib/coach/undo-client", async (o) => ({ ...await o<typeof import("@/lib/coach/undo-client")>(),
  listCoachUndos: mocks.listCoachUndos }));
vi.mock("@/lib/coach/apply-client", async (o) => ({ ...await o<typeof import("@/lib/coach/apply-client")>(),
  undoCoachAction: mocks.undoCoachAction, applyCoachAction: mocks.applyCoachAction }));
vi.mock("@/lib/profile/taste-confirm-client", async (o) => ({
  ...await o<typeof import("@/lib/profile/taste-confirm-client")>(), undoTasteChips: mocks.undoTasteChips }));
const water = { kind: "log_water", actionId: "act-1", flagged: [], ml: 500 } as unknown as CoachAction;
const saved: ChatMessage & { actions: CoachAction[] } = {
  id: UNDO_MESSAGE, role: "assistant", content: "Logged your water.", seq: 2, actions: [water] };
const localToken = { kind: "log_water", date: "2026-10-05", cups: 2 } as unknown as ChatAction["token"];
const record = (over: Partial<CoachUndoView> = {}): CoachUndoView => ({
  id: "rec-1", actionId: "act-1", kind: "log_water", threadId: UNDO_THREAD, messageId: UNDO_MESSAGE,
  createdAt: "2026-10-05T12:00:00Z", expiresAt: "2026-10-12T12:00:00Z", undoneAt: null,
  expired: false, serverUndoable: true,
  card: { type: "generic", kind: over.kind ?? "log_water", title: "Coach change" }, ...over });
const tasteRecord = (over: Partial<CoachUndoView> = {}, dislikes = ["f:mushroom"], cuisines = ["latin_american"]) => record({
  id: "rec-taste", actionId: "act-taste", kind: "confirm_taste_chips",
  card: { type: "taste", kind: "confirm_taste_chips", title: "Taste preferences added",
    added: { dislikes, cuisines }, complete: true }, ...over });
const receipt = (actionId: string, messageId: string | null) => record({ id: `rec-${actionId}`, actionId, kind: "log_meal",
  card: { type: "receipt", kind: "log_meal", title: "Logged Meal 3 on Mon 5 Oct",
    lines: [{ name: "Eggs", grams: 100 }, { name: null, grams: null }], date: "2026-10-05",
    slot: "meal-3", messageId, sourceCheck: messageId ? "match" : "mismatch", complete: true } });
const open = (messages: ChatMessage[] = [saved], userId = "user-1") => {
  mocks.getThread.mockResolvedValue(makePage(messages)); renderShell({ userId, threadId: UNDO_THREAD });
};
const Q = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const QA = (sel: string) => document.querySelectorAll(sel);
const cardEl = (id: string) => waitFor(() => { const el = Q(`[data-action-id='${id}']`); expect(el).not.toBeNull(); return el; });
const [both, none] = [{ dislikes: ["f:mushroom"], cuisines: ["latin_american"] }, { dislikes: [], cuisines: [] }];
const tUndo = (status: string, removed: typeof both, gone: typeof both) => ({
  ok: true, result: { status, actionId: "act-taste", removed, gone, undoneAt: "2026-10-05T13:00:00Z", settings: {} } });
const run = (msgs: ChatMessage[], locals: ChatAction[], recs: CoachUndoView[], prog: Record<string, unknown> = {}) =>
  withServerUndos(msgs, locals, recs, prog as never, mocks.account);
beforeEach(() => { mocks.account = { userId: "user-1", epoch: 1 }; mocks.cache = { messages: [], actions: [] }; });
afterEach(() => {
  cleanup(); localStorage.clear();
  resetFns(mocks.getThread, mocks.listCoachUndos, mocks.undoCoachAction, mocks.applyCoachAction, mocks.undoTasteChips);
});
it.each([["Done", "Left out Brie: not verified."], ["Done before", USED_BEFORE]])(
  "action notices: says %s with a save's notices once it applies", async (chip, notice) => {
    const recipe = { kind: "save_recipe", actionId: "act-1", flagged: [], name: "Eggs on toast",
      items: [] } as unknown as CoachAction;
    const msg = { id: UNDO_MESSAGE, role: "assistant", content: "Saved your recipe.", seq: 2 } as ChatMessage;
    mocks.listCoachUndos.mockResolvedValue([]);
    mocks.applyCoachAction.mockResolvedValue({ status: "applied",
      token: { kind: "save_recipe", recipeId: "r1", rev: 1 }, notices: [notice] });
    mocks.cache = { messages: [msg], actions: [{ action: recipe, status: "pending", messageId: UNDO_MESSAGE }] };
    open([msg]); await findTap("Retry"); await findTxt(notice); txt(chip);
  });
describe("withServerUndos", () => {
  const withChips = { ...saved, tasteChips: { id: "proposal-1" } } as unknown as ChatMessage;
  it("handles generic cards, unmatched taps, empty lists, expiry, receipts, and ordering", () => {
    const [entry] = run([saved], [], [record()]);
    expect(entry).toMatchObject({ status: "applied", messageId: UNDO_MESSAGE, serverUndoable: true,
      server: { card: { type: "generic", kind: "log_water", title: "Coach change" }, createdAt: "2026-10-05T12:00:00Z" } });
    expect(entry.action).toEqual({ kind: "log_water", actionId: "act-1", flagged: [] });
    expect(entry.action).not.toBe(water); expect(entry.token).toBeUndefined();
    expect(run([saved], [], [record({ actionId: "tap-1" })])).toMatchObject([
      { action: { actionId: "tap-1" }, messageId: UNDO_MESSAGE, server: { card: { title: "Coach change" } } }]);
    expect(run([saved], [], [])).toEqual([]); expect(run([], [], [record()])).toEqual([]);
    expect(run([saved], [], [record({ expired: true })])[0].serverUndoable).toBeUndefined();
    expect(run([saved], [], [record({ serverUndoable: false })])[0].serverUndoable).toBeUndefined();
    const any = record({ serverUndoable: false, phoneUndoable: true }); expect(run([saved], [], [any])[0].serverUndoable).toBe(true);
    expect(run([saved], [], [{ ...any, expired: true }])[0].serverUndoable).toBeUndefined(); expect(run([saved], [], [{ ...any, undoneAt: "2026-10-05T13:00:00Z" }])[0].serverUndoable).toBeUndefined();
    const holds = (actions: unknown[], over: Partial<CoachUndoView> = {}) => run([{ ...saved, actions } as ChatMessage], [], [{ ...any, ...over }])[0].server?.what;
    expect(holds([water])).toBe("Logged 2 cups (16 oz) of water"); expect([holds([]), holds([{ ...water, actionId: "act-9" }]), holds([water], { kind: "move_slot" })]).toEqual([undefined, undefined, undefined]);
    expect(run([saved], [], [receipt("m", UNDO_MESSAGE)])[0].messageId).toBe(UNDO_MESSAGE);
    expect(run([saved], [], [receipt("u", null)])[0].messageId).toBeNull();
    const newer = record({ id: "rec-2", actionId: "act-2", createdAt: "2026-10-05T13:00:00Z" });
    expect(run([saved], [], [newer, record(), record()]).map((e) => e.action.actionId)).toEqual(["act-1", "act-2"]);
  });
  it.each([
    ["resting local", withChips, { actionId: "act-taste", status: "applied" as const }, "act-taste", []],
    ["no tasteChips", saved, null, "act-taste", ["act-taste"]],
    ["no local record", withChips, null, "act-taste", ["act-taste"]],
    ["older resolved action", withChips, { actionId: "act-old", status: "undone" as const }, "act-new", ["act-new"]],
    ["pending local", withChips, { actionId: "act-taste", status: "pending" as const }, "act-taste", ["act-taste"]],
  ])("taste-chip visibility: %s", (_l, msg, stored, actionId, expectedIds) => {
    if (stored) writeStoredTasteChips(mocks.account, "proposal-1", { ...stored, dislikes: ["f:mushroom"], cuisines: [] });
    const shown = run([msg], [], [tasteRecord({ actionId }, ["f:mushroom"], [])]);
    expect(shown.map((e) => e.action.actionId)).toEqual(expectedIds);
    if (expectedIds.length) expect(shown[0].serverUndoable).toBe(true);
  });
  it("reconciles local token entries with server undone state and timeout failures", () => {
    const applied: ChatAction = { action: water, status: "applied", messageId: UNDO_MESSAGE, token: localToken };
    const kept = run([saved], [applied], [record()]);
    expect(kept).toHaveLength(1); expect(kept[0].action).toBe(water); expect(kept[0].server).toBeUndefined();
    const undoneRec = record({ undoneAt: "2026-10-05T13:00:00Z" });
    const [undone] = run([saved], [applied], [undoneRec]);
    expect(undone.status).toBe("undone"); expect(undone.token).toBeUndefined();
    expect(run([saved], [], [undoneRec], { "act-1": { status: "undone", already: true } })[0])
      .toMatchObject({ status: "undone", already: true });
    const timedOut: ChatAction = { action: water, status: "failed", messageId: UNDO_MESSAGE,
      reason: "That undo may not have finished. Try again.", token: localToken };
    const [resolved] = run([saved], [timedOut], [undoneRec]);
    expect(resolved).toMatchObject({ status: "undone" }); expect(resolved.reason).toBeUndefined();
  });
});
describe("Undo from a second device", () => {
  it.each([
    ["empty", () => mocks.listCoachUndos.mockResolvedValueOnce([]), "Logged your water.", 1],
    ["expired", () => mocks.listCoachUndos.mockResolvedValueOnce([record({ expired: true })]), "Done", 1],
    ["unreadable", () => mocks.listCoachUndos.mockRejectedValueOnce(new Error("offline")), null, 1],
  ])("handles %s Undo list", async (_l, setup, text, calls) => {
    setup(); open();
    if (text) await findTxt(text);
    await waitFor(() => expect(mocks.listCoachUndos).toHaveBeenCalledTimes(calls));
    if (text === "Logged your water.") {
      expect(mocks.listCoachUndos).toHaveBeenCalledWith(mocks.account, { threadId: UNDO_THREAD });
      expect(QA("[data-action-id]")).toHaveLength(0); noTxt(/taste preferences/i);
    }
    noBtn("Undo");
  });
  const REFUSED = "This can only be undone on the phone that did it.";
  it.each([
    ["fresh", () => mocks.undoCoachAction.mockResolvedValue(undefined), "Undone", null],
    ["already (t23 #8)", () => mocks.undoCoachAction.mockResolvedValue({ already: true }), "This was already undone.", "Undone"],
    ["refused", () => mocks.undoCoachAction.mockRejectedValue(new Error(REFUSED)), REFUSED, null],
  ])("undoes via server with no token: %s", async (_l, setup, expected, extra) => {
    mocks.listCoachUndos.mockResolvedValue([record()]); setup(); open();
    await screen.findByRole("button", { name: "Undo" }); await actTap("Undo");
    expect(mocks.listCoachUndos).toHaveBeenCalledWith(mocks.account, { threadId: UNDO_THREAD });
    expect(mocks.undoCoachAction).toHaveBeenCalledWith("act-1", null, expect.anything());
    await findTxt(expected); if (extra) txt(extra);
  });
  it("draws generic and receipt cards, placing unmatched receipts after conversation", async () => {
    mocks.listCoachUndos.mockResolvedValueOnce([record()]); open(); const card = await cardEl("act-1");
    expect(card.querySelector("h3")?.textContent, "the answer still has the action").toBe("Logged 2 cups (16 oz) of water");
    expect(card.textContent).toMatch(/\d{1,2} Oct, \d{2}:\d{2}/); expect(QA("[data-action-id]")).toHaveLength(1); cleanup();
    mocks.listCoachUndos.mockResolvedValueOnce([receipt("matched", UNDO_MESSAGE), receipt("unmatched", null)]);
    open(); await waitFor(() => expect(QA("[data-action-id]")).toHaveLength(2));
    const [matched, unmatched] = [Q("[data-action-id='matched']"), Q("[data-action-id='unmatched']")];
    expect(matched.querySelector("h3")?.textContent).toBe("Logged Meal 3 on Mon 5 Oct");
    expect([...matched.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Eggs · 100 g", "Unnamed food"]);
    expect(screen.getByText("Logged your water.").compareDocumentPosition(unmatched) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(matched.compareDocumentPosition(unmatched) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
describe("a confirmed taste-chip record (W5b-2 Undo list)", () => {
  it("draws the chips the receipt added, never the time", async () => {
    mocks.listCoachUndos.mockResolvedValue([tasteRecord()]); open(); const card = await cardEl("act-taste");
    expect(card.querySelector("h3")?.textContent).toBe("Taste preferences added");
    expect([...card.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["mushroom", "Mexican and Latin American"]);
  });
  it.each([
    ["undone with removals", tUndo("undone", both, none), "Undone", null],
    ["already_undone empty", tUndo("already_undone", none, both), "This was already undone.", null],
    ["first undo no-op", tUndo("undone", none, both), "Those had already changed in your settings, so Undo made no change.",
      "This was already undone."],
    ["already_undone repeat", tUndo("already_undone", both, none), "This was already undone.", null],
    ["refusal", { ok: false, reason: "refused", status: 422, code: "chip_not_proposed",
      message: "That pick is no longer offered here." }, "That pick is no longer offered here.", null],
  ])("taste undo contract: %s", async (_l, res, expected, absent) => {
    mocks.listCoachUndos.mockResolvedValue([tasteRecord()]); mocks.undoTasteChips.mockResolvedValue(res);
    open(); await screen.findByRole("button", { name: "Undo" }); await actTap("Undo");
    expect(mocks.undoTasteChips).toHaveBeenCalledWith("act-taste", { account: mocks.account });
    expect(mocks.undoCoachAction).not.toHaveBeenCalled(); await findTxt(expected); if (absent) noTxt(absent);
  });
});
it("a composed card's tap passes source, thread, and account owner to apply", async () => {
  mocks.listCoachUndos.mockResolvedValue([]); mocks.applyCoachAction.mockReturnValue(new Promise(() => {}));
  const source = { messageId: UNDO_MESSAGE, cardIndex: 1 };
  mocks.cache = { messages: [saved], actions: [{ action: water, status: "pending", messageId: UNDO_MESSAGE, source }] };
  open(); await findTap("Retry"); await waitFor(() => expect(mocks.applyCoachAction).toHaveBeenCalledTimes(1));
  expect(mocks.applyCoachAction.mock.calls[0][1]).toMatchObject({ source, threadId: UNDO_THREAD, owner: "user-1" });
});
it("U1: a legacy composed-card tap shows once on device 2 as Coach change, with no Eggs card", async () => {
  const [USER, MSG] = ["aaaaaaaa-0000-4000-8000-00000000000a", "3f1b1a2c-0000-4000-8000-000000000011"];
  mocks.account = { userId: USER, epoch: 1 };
  const macros = { kcal: 143, protein: 13, carbs: 1, fat: 10 };
  const eggs = (slot: string, pending?: string) => composedMeal("Eggs", {
    wish: "eggs", slot, fitsTarget: false, totals: macros, target: { kcal: 500, protein: 40, carbs: 50, fat: 15 },
    items: [{ name: "Eggs", foodRefId: "egg", catalogFoodRevisionId: null, grams: 100,
      kcalPer100g: 143, proteinPer100g: 13, carbsPer100g: 1, fatPer100g: 10, macros, verdict: "allowed" }],
    ...(pending ? { pendingSlots: [{ slot: pending, label: "Meal 3" }] } : {}),
  });
  const reads: string[] = [];
  const rows = [{ id: "00000000-0000-4000-8000-000000000001", user_id: USER, thread_id: UNDO_THREAD, message_id: MSG,
    action_id: "tap-meal-3", kind: "set_slot_meal", record_mode: "legacy", source_check: null,
    inverse: { kind: "set_slot_meal", date: "2026-10-05", slot: "meal-3" }, expected_rev: null,
    created_at: "2026-10-05T11:30:00.000Z", undone_at: null, expires_at: "2026-10-12T11:30:00.000Z" }];
  const client = { from: (table: string) => {
    reads.push(table); const fs: ((r: Record<string, unknown>) => boolean)[] = [(r) => r.user_id === USER];
    const c: Record<string, unknown> = { select: () => c, or: () => c, order: () => c, limit: () => c, range: () => c,
      eq: (k: string, v: unknown) => { fs.push((r) => r[k] === v); return c; },
      in: (k: string, vs: unknown[]) => { fs.push((r) => vs.includes(r[k])); return c; },
      then: (res: (v: unknown) => unknown) => Promise.resolve({
        data: (table === "coach_action_undos" ? rows : []).filter((r) => fs.every((f) => f(r))), error: null }).then(res) };
    return c;
  } } as never;
  const page = await listUndos(client, USER, { threadId: UNDO_THREAD }, new Date("2026-10-05T12:00:00.000Z"));
  expect(reads).not.toContain("coach_messages"); mocks.listCoachUndos.mockResolvedValue(page.undos);
  open([{ id: MSG, role: "assistant", content: "Two ways to have eggs.", seq: 2,
    composed: [eggs("meal-3"), eggs("meal-2", "meal-3")] } as unknown as ChatMessage], USER);
  await waitFor(() => expect(QA("[data-action-id]")).toHaveLength(1));
  const card = Q("[data-action-id]");
  expect(card.dataset.actionId).toBe("tap-meal-3"); expect(card.querySelector("h3")?.textContent).toBe("Coach change");
  expect(card.textContent).toMatch(/\d{1,2} Oct, \d{2}:\d{2}/); expect(card.textContent).not.toMatch(/eggs|meal 2|meal 3/i);
  for (const el of QA("[data-action-id]")) expect(el.textContent).not.toMatch(/eggs/i);
  txt("Done"); await findTxt("Undo");
});
