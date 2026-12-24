// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { createRef, useLayoutEffect, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DOCK_BOTTOM_OFFSET, TRAY_OPEN } from "@/components/dock/dock-motion";
import { CoachFrame } from "@/components/coach/CoachShell";
import { KEYBOARD_CLEARANCE, RESTING_CLEARANCE } from "@/components/coach/CoachFrame";
import Transcript, { type TranscriptHandle } from "@/components/coach/Transcript";
import { fetchOlder, getThread, type CachedMessage } from "@/lib/coach-client";
import type { CoachAttachment } from "@/lib/coach/attachments";
import type { ChatMessage } from "@/lib/coach/chat-state";
import { capturePrependAnchor, HISTORY_PAGE_SIZE, prependMessages, restorePrependAnchor } from "@/lib/coach/thread-history";
import { TEST_USER } from "@/tests/helpers/account";
import {
  bindTestAccount, btn, makeMessages, makePage, noBtn, renderShell, setScrollGeometry, stubResizeObserver, tap,
} from "./_w4c3_shell_harness";
const msg = (seq: number): ChatMessage => ({
  id: `message-${seq}`, role: seq % 2 ? "user" : "assistant", content: `Message ${seq}`, seq });
const seqMsgs = (start: number, count: number) => Array.from({ length: count }, (_, i) => msg(start + i));
function HistoryHarness() {
  const [messages, setMessages] = useState<CachedMessage[]>(makeMessages(3, 2));
  const scroller = useRef<HTMLDivElement>(null);
  const pending = useRef<ReturnType<typeof capturePrependAnchor>>(null);
  useLayoutEffect(() => {
    if (scroller.current && pending.current) restorePrependAnchor(scroller.current, pending.current);
    pending.current = null;
  }, [messages]);
  return <div>
    <button type="button" onClick={() => {
      pending.current = capturePrependAnchor(scroller.current!); setMessages((c) => prependMessages(c, makeMessages(1, 2)));
    }}>Older</button>
    <div ref={scroller} data-testid="history-scroller">{messages.map((m) => <p key={m.id}>{m.content}</p>)}</div>
  </div>;
}
function mount(messages: ChatMessage[], geo?: { scrollHeight: number; clientHeight: number; scrollTop: number }, extra = {}) {
  const ref = createRef<TranscriptHandle>();
  const view = render(<Transcript ref={ref} messages={messages} contentVersion={0} {...extra} />);
  const scroller = view.getByLabelText("Conversation");
  const g = geo ? setScrollGeometry(scroller, geo) : undefined;
  const rerender = (ms: ChatMessage[], v: string | number) =>
    view.rerender(<Transcript ref={ref} messages={ms} contentVersion={v} {...extra} />);
  return { ref, view, scroller, g, rerender };
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe("coach thread history", () => {
  beforeEach(() => bindTestAccount(TEST_USER));
  it("preserves the visible anchor when older messages prepend", () => {
    const scroller = render(<HistoryHarness />).getByTestId("history-scroller");
    let top = 80;
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, get: () => scroller.querySelectorAll("p").length === 2 ? 400 : 700 },
      clientHeight: { configurable: true, get: () => 200 },
      scrollTop: { configurable: true, get: () => top, set: (v: number) => { top = v; } },
    });
    tap("Older"); expect(top).toBe(380);
  });
  it.each([
    ["oldest seq and page size", (f: typeof fetch) => fetchOlder("thread-1", 12, 20, { fetchImpl: f }),
      "/api/coach/threads/thread-1?before=12&limit=20"],
    ["restore page size", (f: typeof fetch) => getThread("thread-1", { limit: HISTORY_PAGE_SIZE }, { fetchImpl: f }),
      "/api/coach/threads/thread-1?limit=50"],
  ])("requests %s from the existing endpoint", async (_l, call, url) => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify(makePage([], { id: "thread-1" })),
      { status: 200, headers: { "content-type": "application/json" } }));
    await call(fetchImpl); expect(fetchImpl).toHaveBeenCalledWith(url, expect.any(Object));
  });
});
describe("coach shell layout", () => {
  afterEach(() => Reflect.deleteProperty(window, "visualViewport"));
  const frame = (props = {}) => render(<CoachFrame transcript={<div />} composer={<div />} {...props} />);
  it("keeps the same composer node, clears dock+tray, toggles fixed, and mounts header on demand", () => {
    const composer = (busy: boolean) => <div data-testid="coach-composer" aria-busy={busy} />;
    const view = frame({ transcript: <p>Restoring</p>, composer: composer(true) });
    const orig = view.getByTestId("coach-composer");
    for (const [label, busy] of [["Typing", true], ["Waiting for reply", true], ["Ready", false]] as const) {
      view.rerender(<CoachFrame transcript={<p>{label}</p>} composer={composer(busy)} />);
      expect(view.getByTestId("coach-composer")).toBe(orig);
    }
    const shell = view.getByTestId("coach-shell");
    expect(RESTING_CLEARANCE).toContain(`max(${TRAY_OPEN}px, var(--dock-height, 0px)) + ${DOCK_BOTTOM_OFFSET + 12}px`);
    expect(shell.style.paddingBottom).toBe(RESTING_CLEARANCE); expect(shell.style.position).toBe("fixed");
    expect(shell.style.flexDirection).toBe("column"); expect(view.container.innerHTML).not.toContain("column-reverse");
    expect(view.container.querySelector("header")).toBeNull();
    view.rerender(<CoachFrame fill="parent" header={<span>Back</span>} transcript={<div />} composer={<div />} />);
    expect(view.getByTestId("coach-shell").style.position).toBe("");
    expect(view.getByText("Back").closest("header")).not.toBeNull();
  });
  it("updates the visual viewport height on resize", () => {
    const listeners = new Map<string, EventListener>();
    const viewport = { height: 700, offsetTop: 4,
      addEventListener: vi.fn((n: string, l: EventListener) => listeners.set(n, l)),
      removeEventListener: vi.fn((n: string) => listeners.delete(n)) };
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => { cb(0); return 1; });
    const shell = frame().getByTestId("coach-shell");
    expect(shell.style.getPropertyValue("--visual-viewport-height")).toBe("700px");
    expect(shell.style.getPropertyValue("--visual-viewport-offset-top")).toBe("4px");
    viewport.height = 612; act(() => listeners.get("resize")?.(new Event("resize")));
    expect(shell.style.getPropertyValue("--visual-viewport-height")).toBe("612px");
    expect(shell.style.paddingBottom).toBe(KEYBOARD_CLEARANCE);
  });
});
describe("coach transcript bottom follow", () => {
  it.each(["restore", "send", "reply"])("follows the bottom after %s near the bottom", (reason) => {
    const t = mount([msg(1)], { scrollHeight: 600, clientHeight: 300, scrollTop: 270 });
    act(() => t.ref.current?.captureBeforeUpdate()); t.rerender(seqMsgs(1, 2), `${reason}-1`);
    expect(t.g!.top()).toBe(600);
  });
  it.each([["less than a screen up while streaming", 600, 300, 150], ["more than one viewport away", 1_000, 200, 100]])(
    "does not yank a reader %s, offers pill, and jumps on tap", (_l, scrollHeight, clientHeight, scrollTop) => {
      const t = mount([msg(1)], { scrollHeight, clientHeight, scrollTop });
      fireEvent.scroll(t.scroller); act(() => t.ref.current?.captureBeforeUpdate()); t.rerender(seqMsgs(1, 2), 1);
      expect(t.g!.top()).toBe(scrollTop); expect(btn("New message")).not.toBeNull();
      tap("New message"); expect(t.g!.top()).toBe(scrollHeight); noBtn("New message");
    });
  it("always follows the reader's own send", () => {
    const t = mount([msg(1)], { scrollHeight: 600, clientHeight: 300, scrollTop: 0 });
    fireEvent.scroll(t.scroller); act(() => t.ref.current?.captureBeforeUpdate(true)); t.rerender(seqMsgs(1, 2), 1);
    expect(t.g!.top()).toBe(600);
  });
  it("announces a reply that lands, never the restored history", () => {
    const t = mount(seqMsgs(1, 2)); const live = t.view.getByRole("status");
    expect(live.textContent).toBe(""); t.rerender(seqMsgs(1, 3), 1); expect(live.textContent).toBe("");
    t.rerender(seqMsgs(1, 4), 2); expect(live.textContent).toContain("Message 4");
    expect(t.scroller.getAttribute("aria-live")).toBeNull();
  });
  it("stays silent when a failed question is taken away and the old reply is last again", () => {
    const t = mount(seqMsgs(1, 2)); const live = t.view.getByRole("status");
    t.rerender(seqMsgs(1, 3), 1); t.rerender(seqMsgs(1, 2), 2); expect(live.textContent).toBe("");
    t.rerender(seqMsgs(1, 3), 3); t.rerender(seqMsgs(1, 4), 4); expect(live.textContent).toContain("Message 4");
  });
  it("keeps the bottom pinned on card growth and corrects a prepend anchor until scroll", () => {
    const getResize = stubResizeObserver();
    const a = mount([msg(1)], { scrollHeight: 1_000, clientHeight: 200, scrollTop: 800 });
    fireEvent.scroll(a.scroller); a.g!.setHeight(1_200); act(() => getResize()([], {} as ResizeObserver));
    expect(a.g!.top()).toBe(1_200); cleanup();
    const b = mount(seqMsgs(3, 2), { scrollHeight: 400, clientHeight: 200, scrollTop: 80 });
    act(() => b.ref.current?.capturePrependAnchor()); b.g!.setHeight(700); b.rerender(seqMsgs(1, 4), 0);
    act(() => b.ref.current?.restorePrependAnchor()); expect(b.g!.top()).toBe(380);
    b.g!.setHeight(800); act(() => getResize()([], {} as ResizeObserver)); expect(b.g!.top()).toBe(480);
    b.g!.setTop(450); fireEvent.scroll(b.scroller); b.g!.setHeight(900);
    act(() => getResize()([], {} as ResizeObserver)); expect(b.g!.top()).toBe(450);
  });
  it("keeps the visible row during an in-flight prepend, resumes follow, and loads within 200px", () => {
    const a = mount(seqMsgs(3, 2), { scrollHeight: 400, clientHeight: 200, scrollTop: 80 });
    fireEvent.scroll(a.scroller); act(() => a.ref.current?.capturePrependAnchor()); a.g!.setHeight(500);
    a.rerender(seqMsgs(3, 3), 1); expect(a.g!.top()).toBe(80);
    act(() => a.ref.current?.capturePrependAnchor()); a.g!.setHeight(800); a.rerender(seqMsgs(1, 5), 1);
    act(() => a.ref.current?.restorePrependAnchor()); expect(a.g!.top()).toBe(380);
    a.g!.setTop(600); fireEvent.scroll(a.scroller); act(() => a.ref.current?.captureBeforeUpdate()); a.g!.setHeight(900);
    a.rerender(seqMsgs(1, 6), 2); expect(a.g!.top()).toBe(900); cleanup();
    const onLoadOlder = vi.fn();
    const b = mount([msg(1)], { scrollHeight: 1_000, clientHeight: 200, scrollTop: 199 }, { hasOlder: true, onLoadOlder });
    fireEvent.scroll(b.scroller); expect(onLoadOlder).toHaveBeenCalledOnce();
  });
});
describe("turn account guard (JG-003)", () => {
  const scan = { kind: "barcode", v: 1, gtin14: "00012345678905", foodRefId: "11111111-1111-4111-8111-111111111111",
    revisionId: "1", localDate: "2026-09-19", scannedAt: "2026-09-19T16:00:00.000Z" } as CoachAttachment;
  const fetchMock = vi.fn((_url: string) => new Promise<Response>(() => {}));
  const turns = () => fetchMock.mock.calls.filter(([u]) => /coach/.test(String(u)));
  beforeEach(() => { localStorage.clear(); fetchMock.mockClear(); vi.stubGlobal("fetch", fetchMock); bindTestAccount("user-a"); });
  it.each(["Ask", "Scan"])("%s: nothing is sent once the account changed", async (name) => {
    const props = { userId: "user-a", ask: "plan salmon", attach: { attachment: scan, label: "Scanned crackers", button: "Scan" } };
    renderShell(props); tap(name); await waitFor(() => expect(turns()).toHaveLength(1), { timeout: 3_000 });
    cleanup(); fetchMock.mockClear(); renderShell(props); bindTestAccount("user-b"); tap(name);
    await new Promise((done) => setTimeout(done, 1_100)); expect(turns()).toHaveLength(0);
  });
});
