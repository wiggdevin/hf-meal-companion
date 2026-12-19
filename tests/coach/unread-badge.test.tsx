// @vitest-environment jsdom
/** Weekly review unread marks on dock bubble, Chat tile, /coach Conversations button, and review row. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadSummary } from "@/lib/coach-client";
import type { SpeechHandlers } from "@/lib/coach/speech-api";
import { bindAccount, currentAccountOrNull, markAccountReady, unbindAccount } from "@/lib/device/account";
import {
  beginThreadOpen, beginThreadRead, noteThreads, resetUnreadForTests, settleThreadOpen, startUnreadTracking,
} from "@/components/coach/unread-threads";
import { btn, findBtn, findTap, findTxt, noTxt, resetFns, tap } from "./shell/_w4c3_dom";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const mocks = vi.hoisted(() => ({
  list: vi.fn(), count: vi.fn(), path: "/foods", mounts: 0, open: "ok" as "ok" | "fail" | "uncleared" | "hold",
  deleteThread: vi.fn(), clearThread: vi.fn(), renameThread: vi.fn(), settle: null as null | (() => void),
  getSession: vi.fn(async () => ({ data: { session: { user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } } } })),
}));
vi.mock("@/lib/coach/speech-api", () => ({
  micAvailable: () => true, startListening: (_h: SpeechHandlers) => ({ stop: vi.fn(), abort: vi.fn() }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.path, useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ auth: {
  getSession: mocks.getSession, onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
} }) }));
vi.mock("@/lib/coach-client", async (o) => ({ ...await o<typeof import("@/lib/coach-client")>(), listThreads: mocks.list }));
vi.mock("@/components/CaptureSheet", () => ({ default: () => null }));
vi.mock("@/lib/coach/threads-client", async (o) => ({ ...await o<typeof import("@/lib/coach/threads-client")>(),
  deleteThread: mocks.deleteThread, clearThreadMessages: mocks.clearThread, renameThread: mocks.renameThread }));
vi.mock("@/components/CoachChat", async () => {
  const { useEffect, useState } = await import("react");
  return { default: function MockCoachChat(props: {
    threadId: string | null; header: ReactNode; onThreadOpened?: (id: string, c: boolean, k?: string) => void;
  }) {
    const { threadId, header, onThreadOpened } = props;
    const blocked = (props as { readOnly?: unknown }).readOnly === true;
    const [mount] = useState(() => ++mocks.mounts);
    useEffect(() => {
      if (!threadId) return;
      const kind = threadId.startsWith("review") ? "weekly_review" : "chat";
      if (mocks.open === "hold") { mocks.settle = () => onThreadOpened?.(threadId, true, kind); return; }
      queueMicrotask(() => onThreadOpened?.(threadId, mocks.open === "ok", mocks.open === "fail" ? undefined : kind));
    }, [threadId, onThreadOpened]);
    return <div data-testid="chat" data-thread={threadId ?? "new"} data-mount={mount}
      data-replies={blocked ? "blocked" : "open"}>{header}</div>;
  } };
});
const chat: ThreadSummary = { id: "chat-1", kind: "chat", title: "Lunch ideas",
  lastMessageAt: "2026-10-04T12:00:00Z", unread: false };
const review = (unread: boolean): ThreadSummary => ({ id: "review-1", kind: "weekly_review",
  title: "Weekly review", lastMessageAt: "2026-10-04T23:10:00Z", unread });
const [IMPORT_BUDGET_MS, SAVED] = [30_000, "Conversations, 1 saved"];
let stop: (() => void) | null = null;
const noteUnread = () => act(() => noteThreads([chat, review(true)], currentAccountOrNull(), beginThreadRead()));
const chatAttr = (a: string) => screen.getByTestId("chat").getAttribute(a);
const dot = () => document.querySelector("[data-unread-dot]");
const renderWithCap = (el: ReactNode, scan = false, captureMethods: string[] = []) =>
  import("@/components/CapabilitiesProvider").then(({ CapabilitiesProvider }) =>
    render(<CapabilitiesProvider value={{ coach: true, scan, captureMethods: captureMethods as never }}>{el}</CapabilitiesProvider>));
const menuTap = (menu: HTMLElement, name: string) => fireEvent.click(within(menu).getByRole("button", { name }));
beforeEach(() => {
  resetFns(mocks.list, mocks.count, mocks.deleteThread, mocks.clearThread, mocks.renameThread);
  mocks.count.mockResolvedValue(1); Object.assign(mocks, { path: "/foods", mounts: 0, open: "ok", settle: null });
  localStorage.clear(); unbindAccount(); resetUnreadForTests({ list: mocks.list, count: mocks.count });
});
afterEach(() => { cleanup(); stop?.(); stop = null; unbindAccount(); });
beforeAll(async () => {
  await Promise.all([import("@/components/TabBar"), import("@/app/coach/CoachScreen"), import("@/components/CapabilitiesProvider")]);
}, IMPORT_BUDGET_MS);
describe("the dock's bubble", () => {
  const renderDock = async () => {
    const { default: TabBar } = await import("@/components/TabBar");
    await renderWithCap(<TabBar />, false, ["photo"]); act(() => markAccountReady(bindAccount(A)));
  };
  it("carries a dot while a review is unread, mirrors on Chat tile, and drops both once opened", async () => {
    mocks.list.mockResolvedValue([chat, review(true)]); await renderDock();
    const bubble = await findBtn("Ask JADOS, new weekly review");
    expect(bubble.querySelector("[data-unread-dot]")).not.toBeNull(); expect(mocks.list).toHaveBeenCalledTimes(1);
    fireEvent.click(bubble); tap("Attach"); expect(btn("Open chat, new weekly review")).toBeTruthy();
    act(() => { const attempt = beginThreadOpen("review-1"); settleThreadOpen("review-1", true, attempt); });
    expect(btn("Open chat")).toBeTruthy(); await waitFor(() => expect(dot()).toBeNull());
  });
  it.each([
    ["every thread is read", () => mocks.list.mockResolvedValue([chat, review(false)]), true],
    ["list call fails", () => mocks.list.mockRejectedValue(new Error("offline")), true],
    ["coach is off (count 404)", () => mocks.count.mockResolvedValue(null), false],
  ])("shows no dot and no error when %s", async (_l, setup, callsList) => {
    setup(); await renderDock();
    await waitFor(() => expect(callsList ? mocks.list : mocks.count).toHaveBeenCalledTimes(1));
    if (!callsList) expect(mocks.list).not.toHaveBeenCalled();
    expect(btn("Ask JADOS")).toBeTruthy(); expect(dot()).toBeNull(); expect(screen.queryByRole("alert")).toBeNull();
  });
  it("clears on sign-out", async () => {
    mocks.list.mockResolvedValue([review(true)]); await renderDock();
    await findBtn("Ask JADOS, new weekly review"); act(() => { unbindAccount(); }); expect(btn("Ask JADOS")).toBeTruthy();
  });
});
describe("the Conversations list on /coach", () => {
  const renderCoach = async (waitThread = "chat-1") => {
    const { default: CoachScreen } = await import("@/app/coach/CoachScreen");
    await renderWithCap(<CoachScreen />);
    if (waitThread) await waitFor(() => expect(chatAttr("data-thread")).toBe(waitThread));
  };
  const openReviewRow = async () => {
    const conv = await findBtn(/^Conversations.*new weekly review$/);
    expect(conv.querySelector("[data-unread-dot]")).not.toBeNull(); fireEvent.click(conv);
    const row = await findBtn(/^New:\s*Weekly review/);
    await waitFor(() => expect(row.hasAttribute("disabled")).toBe(false)); return row;
  };
  beforeEach(async () => {
    mocks.list.mockResolvedValue([chat, review(true)]); act(() => markAccountReady(bindAccount(A)));
    stop = startUnreadTracking(); await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1));
  });
  it("marks the review's own row, and opening it clears the mark", async () => {
    await renderCoach(); const row = await openReviewRow();
    expect(row.querySelector("[data-unread-dot]")).not.toBeNull(); expect(btn("More for Weekly review")).toBeTruthy();
    expect(btn(/^Lunch ideas/).querySelector("[data-unread-dot]")).toBeNull(); fireEvent.click(row);
    expect(chatAttr("data-thread")).toBe("review-1"); noTxt(/read only/i); expect(btn(/^Conversations, 1 saved$/)).toBeTruthy();
  });
  it("offers an unread review from any chat, and Read it opens it with focus and open replies", async () => {
    await renderCoach(); const notice = await screen.findByText("Your weekly review is ready.");
    const readIt = within(notice.closest(".notice") as HTMLElement).getByRole("button", { name: "Read it" });
    readIt.focus(); fireEvent.click(readIt); expect(chatAttr("data-thread")).toBe("review-1");
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Weekly review" }));
    noTxt("Your weekly review is ready."); expect(chatAttr("data-replies")).toBe("open");
  });
  it.each(["fail", "uncleared"] as const)("puts the mark back when opening read answers %s", async (mode) => {
    mocks.open = mode; await renderCoach();
    if (mode === "fail") fireEvent.click(await openReviewRow()); else await findTap("Read it");
    expect(chatAttr("data-thread")).toBe("review-1"); await findBtn(`${SAVED}, new weekly review`);
  });
  it("hides the mark during read and reloads on concurrent or subsequent delivery", async () => {
    mocks.open = "hold"; await renderCoach(); await findTap("Read it"); expect(btn(SAVED)).toBeTruthy();
    const beforeHold = chatAttr("data-mount"); noteUnread(); expect(btn(SAVED)).toBeTruthy();
    mocks.open = "ok"; await act(async () => { mocks.settle?.(); await Promise.resolve(); });
    await waitFor(() => expect(chatAttr("data-mount")).not.toBe(beforeHold)); expect(chatAttr("data-thread")).toBe("review-1");
    await findBtn(SAVED); const afterSettle = chatAttr("data-mount");
    await act(async () => { await Promise.resolve(); }); noteUnread();
    await waitFor(() => expect(chatAttr("data-mount")).not.toBe(afterSettle));
    expect(chatAttr("data-thread")).toBe("review-1"); await findBtn(SAVED);
  });
  it("lists the review before refresh and knows a resumed review when list fails", async () => {
    await renderCoach(); mocks.list.mockRejectedValue(new Error("offline")); await findTap(/^Conversations/);
    await findTxt("Could not refresh conversations."); expect(btn(/^(New:\s*)?Weekly review/)).toBeTruthy();
    cleanup(); localStorage.setItem(`smc:coach:current:${A}`, "review-1");
    await renderCoach("review-1"); await screen.findByRole("heading", { name: "Weekly review" });
  });
  it("manages a review like a chat: rename, clear (drops dot), and delete", async () => {
    const openMenu = async () => {
      await renderCoach(); await findTap(/^Conversations/);
      const more = await findBtn("More for Weekly review");
      await waitFor(() => expect(more.hasAttribute("disabled")).toBe(false));
      fireEvent.click(more); return screen.getByRole("group", { name: "Actions for Weekly review" });
    };
    mocks.renameThread.mockResolvedValue({ id: "review-1", title: "Sunday notes", kind: "weekly_review", lastMessageAt: null });
    menuTap(await openMenu(), "Rename");
    fireEvent.change(screen.getByRole("textbox", { name: "Chat name" }), { target: { value: "Sunday notes" } });
    tap("Save"); await findBtn(/^(New:\s*)?Sunday notes/);
    expect(mocks.renameThread).toHaveBeenCalledWith("review-1", "Sunday notes"); cleanup();
    mocks.clearThread.mockResolvedValue(undefined); const cm = await openMenu();
    menuTap(cm, "Clear messages"); menuTap(cm, "Clear for good");
    await waitFor(() => expect(mocks.clearThread).toHaveBeenCalledWith("review-1"));
    await findBtn(SAVED); expect(btn(/^Weekly review/)).toBeTruthy(); await waitFor(() => expect(dot()).toBeNull()); cleanup();
    mocks.deleteThread.mockResolvedValue("deleted"); const dm = await openMenu();
    menuTap(dm, "Delete"); menuTap(dm, "Delete for good");
    await waitFor(() => expect(mocks.deleteThread).toHaveBeenCalledWith("review-1"));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^(New:\s*)?Weekly review/ })).toBeNull());
    expect(btn(SAVED)).toBeTruthy();
  });
  it("never lets an older first list replace a newer refresh", async () => {
    let first: (rows: ThreadSummary[]) => void = () => {};
    const newer: ThreadSummary = { id: "chat-2", kind: "chat", title: "Dinner plans",
      lastMessageAt: "2026-10-05T08:00:00Z", unread: false };
    mocks.list.mockImplementationOnce(() => new Promise((r) => { first = r; }))
      .mockResolvedValueOnce([newer, chat, review(true)]);
    await renderCoach(""); await findTap(/^Conversations/); await findBtn(/^Dinner plans/);
    await act(async () => { first([chat]); await Promise.resolve(); });
    expect(btn(/^Dinner plans/)).toBeTruthy(); expect(btn(/^(New:\s*)?Weekly review/)).toBeTruthy();
  });
});
