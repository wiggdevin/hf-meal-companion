// @vitest-environment jsdom
/**
 * Weekly review unread tracking on the phone (components/coach/unread-threads.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ThreadSummary } from "@/lib/coach-client";
import { bindAccount, currentAccountOrNull, markAccountReady, unbindAccount } from "@/lib/device/account";
import {
  UNREAD_POLL_GAP_MS, beginThreadOpen, beginThreadRead, dropThreadMark, isDeliveredAgain, noteThreads,
  pollUnread, resetUnreadForTests, settleThreadOpen, startUnreadTracking, useUnreadThreads,
} from "@/components/coach/unread-threads";

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
const review = (unread: boolean, id = "review-1"): ThreadSummary =>
  ({ id, kind: "weekly_review", title: "Weekly review", lastMessageAt: "2026-10-04T23:10:00Z", unread });
const chat: ThreadSummary = { id: "chat-1", kind: "chat", title: "Lunch", lastMessageAt: null, unread: false };

let now = 1_000_000;
const list = vi.fn<(opts: unknown) => Promise<ThreadSummary[]>>();
const count = vi.fn<(opts: unknown) => Promise<number | null>>();
let visibility: DocumentVisibilityState = "visible";
let stop: (() => void) | null = null;
let attempt = 0;

const signIn = (uid: string) => markAccountReady(bindAccount(uid));
const unreadIds = () => renderHook(() => useUnreadThreads()).result.current.map((t) => t.id);
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const vis = async (next: DocumentVisibilityState) => {
  visibility = next; document.dispatchEvent(new Event("visibilitychange")); await settle();
};
const afterGap = async () => { now += UNREAD_POLL_GAP_MS; await pollUnread(); };
const boot = async (rows: ThreadSummary[] = [review(true)]) => {
  list.mockResolvedValueOnce(rows); signIn(A); stop = startUnreadTracking(); await settle();
  return currentAccountOrNull();
};
const open = (id = "review-1") => { act(() => { attempt = beginThreadOpen(id); }); return attempt; };
const note = (unread: boolean, account = currentAccountOrNull(), seq = beginThreadRead(), id = "review-1") =>
  act(() => noteThreads([review(unread, id)], account, seq));
const settleOpen = (ok: boolean, tok = attempt, id = "review-1") => act(() => settleThreadOpen(id, ok, tok));
const drop = (id = "review-1") => act(() => dropThreadMark(id));
const reset = () => { unbindAccount(); resetUnreadForTests({ count, list, now: () => now }); };
beforeEach(() => {
  now = 1_000_000; list.mockReset(); count.mockReset().mockResolvedValue(1); visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility); reset();
});
afterEach(() => { cleanup(); stop?.(); stop = null; unbindAccount(); vi.restoreAllMocks(); });
describe("asking for unread threads", () => {
  it("asks on sign-in, polls every 30 s while visible, joins concurrent polls, and shares one listener", async () => {
    list.mockResolvedValue([review(true), chat]); stop = startUnreadTracking(); expect(list).not.toHaveBeenCalled();
    signIn(A); await settle();
    expect([list.mock.calls.length, list.mock.calls[0][0], unreadIds()]).toEqual([1, { account: currentAccountOrNull() }, ["review-1"]]);
    now += 5_000; await vis("hidden"); await vis("visible"); expect(list).toHaveBeenCalledTimes(1);
    now += UNREAD_POLL_GAP_MS; await vis("hidden"); await pollUnread(); expect(list).toHaveBeenCalledTimes(1);
    await vis("visible"); expect(list).toHaveBeenCalledTimes(2);
    await vis("hidden"); await vis("visible"); expect(list).toHaveBeenCalledTimes(2);
    stop(); list.mockReset(); count.mockReset().mockResolvedValue(1);
    let answer: (rows: ThreadSummary[]) => void = () => {};
    list.mockImplementation(() => new Promise((r) => { answer = r; })); reset();
    signIn(A); stop = startUnreadTracking(); now += UNREAD_POLL_GAP_MS * 2;
    void pollUnread(); void pollUnread(); await settle();
    expect([count.mock.calls.length, list.mock.calls.length]).toEqual([1, 1]);
    answer([review(true)]); await settle(); expect(unreadIds()).toEqual(["review-1"]);
    stop(); list.mockReset().mockResolvedValue([]);
    const [first, second] = [startUnreadTracking(), startUnreadTracking()]; await settle();
    expect(list).toHaveBeenCalledTimes(1);
    first(); now += UNREAD_POLL_GAP_MS; await vis("visible"); expect(list).toHaveBeenCalledTimes(2);
    second(); now += UNREAD_POLL_GAP_MS; await vis("visible"); expect(list).toHaveBeenCalledTimes(2);
  });
});
describe("the marks", () => {
  it("survives errors, clears on open, respects request order, and drops old-account answers", async () => {
    const account = await boot();
    list.mockRejectedValueOnce(new Error("offline")); await expect(afterGap()).resolves.toBeUndefined();
    expect(unreadIds()).toEqual(["review-1"]);
    list.mockResolvedValueOnce({ error: "bad" } as unknown as ThreadSummary[]); await afterGap();
    expect(unreadIds()).toEqual(["review-1"]);
    let answer: (rows: ThreadSummary[]) => void = () => {};
    list.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    now += UNREAD_POLL_GAP_MS; const running = pollUnread(); await settle();
    open(); expect(unreadIds()).toEqual([]); settleOpen(true); answer([review(true)]); await running;
    expect(unreadIds()).toEqual([]);
    list.mockResolvedValueOnce([review(true)]); await afterGap(); expect(unreadIds()).toEqual(["review-1"]);
    let older: (rows: ThreadSummary[]) => void = () => {};
    list.mockImplementationOnce(() => new Promise((r) => { older = r; }));
    now += UNREAD_POLL_GAP_MS; const req = pollUnread(); await settle();
    note(true); older([review(false)]); await req; expect(unreadIds()).toEqual(["review-1"]);
    note(true, account, beginThreadRead(), "r-2");
    note(true, { userId: B, epoch: 999 }, beginThreadRead(), "r-3");
    expect(unreadIds()).toEqual(["r-2"]);
    act(() => { unbindAccount(); }); expect(unreadIds()).toEqual([]);
    let late: (rows: ThreadSummary[]) => void = () => {};
    list.mockImplementationOnce(() => new Promise((r) => { late = r; }));
    act(() => signIn(A)); await settle();
    list.mockResolvedValueOnce([chat]); act(() => signIn(B)); await settle();
    late([review(true)]); await settle(); expect(unreadIds()).toEqual([]);
  });
  it.each<[string, boolean, boolean, string[]]>([
    ["failed read with unread list mid-read", true, false, ["review-1"]],
    ["failed read with read list mid-read", false, false, []],
    ["succeeded read with read list mid-read", false, true, []],
  ])("handles %s", async (_l, listUnread, ok, expected) => {
    const account = await boot(); open(); expect(unreadIds()).toEqual([]);
    note(listUnread, account); if (!ok && listUnread) expect(unreadIds()).toEqual([]);
    settleOpen(ok); await settle(); expect(unreadIds()).toEqual(expected);
    if (ok) expect(list).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])("re-checks after read when unread list was asked before=%s", async (askedFirst) => {
    const account = await boot(); const seq = askedFirst ? beginThreadRead() : 0;
    open(); note(true, account, askedFirst ? seq : beginThreadRead());
    list.mockResolvedValueOnce([review(true)]); settleOpen(true); await settle();
    expect([list.mock.calls.length, unreadIds(), isDeliveredAgain("review-1")]).toEqual([2, ["review-1"], true]);
  });
  it("settles only from newest opening and distinguishes new delivery from failed read", async () => {
    const account = await boot(); const [first, latest] = [open(), open()];
    settleOpen(true, first); note(true, account); expect(unreadIds()).toEqual([]);
    settleOpen(false, latest); expect([unreadIds(), isDeliveredAgain("review-1")]).toEqual([["review-1"], false]);
    open(); settleOpen(true); note(true, account); expect(isDeliveredAgain("review-1")).toBe(true);
    open(); expect(isDeliveredAgain("review-1")).toBe(false);
  });
});
describe("cheap count and server-dropped marks", () => {
  it("skips list on 0/null/error, respects request order & hidden state, and handles dropped marks", async () => {
    await boot(); expect([count.mock.calls.length, list.mock.calls.length]).toEqual([1, 1]);
    count.mockResolvedValueOnce(0); await afterGap(); expect([list.mock.calls.length, unreadIds()]).toEqual([1, []]);
    count.mockResolvedValueOnce(null); await afterGap(); expect(list).toHaveBeenCalledTimes(1);
    list.mockResolvedValueOnce([review(true)]); count.mockResolvedValueOnce(1); await afterGap();
    expect(unreadIds()).toEqual(["review-1"]);
    count.mockRejectedValueOnce(new Error("offline")); await expect(afterGap()).resolves.toBeUndefined();
    expect(unreadIds()).toEqual(["review-1"]);
    let zero: (v: number) => void = () => {};
    count.mockImplementationOnce(() => new Promise((r) => { zero = r; }));
    now += UNREAD_POLL_GAP_MS; const req = pollUnread();
    note(true); zero(0); await req; expect(unreadIds()).toEqual(["review-1"]);
    stop?.(); list.mockReset().mockResolvedValue([review(true)]);
    let answerCount: (n: number) => void = () => {};
    count.mockImplementationOnce(() => new Promise<number>((r) => { answerCount = r; })); reset();
    signIn(A); stop = startUnreadTracking(); await settle();
    await vis("hidden"); answerCount(1); await settle(); expect(list).not.toHaveBeenCalled();
    await vis("visible"); expect([list.mock.calls.length, unreadIds()]).toEqual([1, ["review-1"]]);
    const account = currentAccountOrNull();
    open(); const b1 = beginThreadRead(); drop(); note(true, account, b1); settleOpen(false); expect(unreadIds()).toEqual([]);
    const b2 = beginThreadRead(); drop(); open(); note(true, account, b2); settleOpen(false); expect(unreadIds()).toEqual([]);
    open(); drop(); note(true, account); expect(unreadIds()).toEqual(["review-1"]);
    settleOpen(true); expect(unreadIds()).toEqual(["review-1"]);
    drop(); note(true, account); expect(unreadIds()).toEqual(["review-1"]);
  });
});
