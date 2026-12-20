// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CoachScreen from "@/app/coach/CoachScreen";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import ConversationPicker from "@/components/coach/ConversationPicker";
import { btn, click, hasText, noRole } from "@/tests/coach/_w4c1_b3_helpers";
import { deferred } from "@/tests/coach/_w4c1_helpers";

const mocks = vi.hoisted(() => ({
  list: vi.fn(), mounts: 0,
  authListeners: [] as ((event: string, session: { user: { id: string } } | null) => void)[],
  getSession: vi.fn(async () => ({ data: { session: { user: { id: "owner-a" } } } })),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ auth: { getSession: mocks.getSession,
  onAuthStateChange: (l: (e: string, s: { user: { id: string } } | null) => void) => {
    mocks.authListeners.push(l); return { data: { subscription: { unsubscribe: vi.fn() } } };
  } } }) }));
vi.mock("@/lib/coach-client", async (orig) => ({
  ...await orig<typeof import("@/lib/coach-client")>(), listThreads: mocks.list,
}));
vi.mock("@/components/CaptureSheet", () => ({ default: () => null }));
vi.mock("@/components/CoachChat", async () => {
  const { useState } = await import("react");
  const MockCoachChat = ({ threadId, onThreadSaved, header, onBusyChange }: {
    threadId: string | null; onThreadSaved: (id: string) => void; header: React.ReactNode; onBusyChange: (b: boolean) => void;
  }) => {
    const [mount] = useState(() => ++mocks.mounts);
    return <div data-testid="chat" data-thread={threadId ?? "new"} data-mount={mount}>{header}
      <button type="button" onClick={() => onThreadSaved("saved-new")}>Simulate saved reply</button>
      <button type="button" onClick={() => onBusyChange(true)}>Simulate busy turn</button></div>;
  };
  return { default: MockCoachChat };
});

const thread = (id: string) => ({ id, kind: "chat" as const, title: `Chat ${id}`, lastMessageAt: "2026-09-27T12:00:00Z" });
const attr = (k: string) => screen.getByTestId("chat").getAttribute(k);
const open = () => click(/^Conversations/);
const renderCoach = () => render(
  <CapabilitiesProvider value={{ coach: true, scan: false, captureMethods: [] }}><CoachScreen /></CapabilitiesProvider>,
);
const waitEnabled = (name: string | RegExp) => waitFor(() => expect(btn(name).disabled).toBe(false));
beforeEach(() => { mocks.mounts = 0; mocks.list.mockReset(); mocks.authListeners.length = 0; localStorage.clear(); });
afterEach(cleanup);

it("opens owned chats, caps at 8 grandfathered chats, and remounts only on select/New", async () => {
  mocks.list.mockResolvedValue([thread("a"), thread("b")]); renderCoach();
  await waitFor(() => expect(attr("data-thread")).toBe("a"));
  const firstMount = attr("data-mount");
  open(); await waitEnabled(/^Chat b/); click(/^Chat b/);
  expect(attr("data-thread")).toBe("b"); expect(attr("data-mount")).not.toBe(firstMount);
  open(); await waitEnabled("New chat"); click("New chat");
  const newMount = attr("data-mount"); expect(attr("data-thread")).toBe("new");
  click("Simulate saved reply"); expect(attr("data-mount")).toBe(newMount);
  expect(localStorage.getItem("smc:coach:current:owner-a")).toBe("saved-new"); cleanup();

  mocks.list.mockResolvedValue(Array.from({ length: 9 }, (_, i) => thread(String(i + 1)))); renderCoach();
  await waitFor(() => expect(screen.getByTestId("chat")).toBeTruthy());
  open(); noRole("button", "New chat"); hasText(/Delete 2 to start a new chat/);
  await waitEnabled("New chat · make room first"); click("New chat · make room first");
  expect(attr("data-thread")).toBe("1"); hasText("Delete a chat to make room"); btn(/^Chat 9/);
});

it("blocks switching during refresh/busy turn, discards stale lists, and selects picker source", async () => {
  const refresh = deferred<ReturnType<typeof thread>[]>();
  mocks.list.mockResolvedValueOnce([thread("a"), thread("b")]).mockReturnValueOnce(refresh.promise); renderCoach();
  await waitFor(() => expect(attr("data-thread")).toBe("a"));
  open(); expect(btn(/^Chat b/).disabled).toBe(true);
  refresh.resolve([thread("a"), thread("b")]); await waitEnabled(/^Chat b/);
  fireEvent.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!); click("Simulate busy turn"); open();
  hasText("Finishing this reply…"); expect(btn(/^Chat b/).disabled).toBe(true);
  click(/^Chat b/); expect(attr("data-thread")).toBe("a"); cleanup();

  mocks.authListeners.length = 0;
  const stale = deferred<ReturnType<typeof thread>[]>();
  mocks.list.mockReset().mockReturnValueOnce(stale.promise).mockResolvedValue([thread("account-b")]); renderCoach();
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1));
  mocks.authListeners[0]("SIGNED_IN", { user: { id: "owner-b" } });
  await waitFor(() => expect(attr("data-thread")).toBe("account-b"));
  stale.resolve([thread("account-a")]); open();
  await waitFor(() => btn(/^Chat account-b/)); noRole("button", /^Chat account-a/); cleanup();

  render(<ConversationPicker mode="source" threads={[thread("current"), thread("other")]}
    currentThreadId="current" selectedSourceId="other" busy={false} loading={false} error={null}
    onSelect={vi.fn()} onNew={vi.fn()} onClose={vi.fn()} onRetry={vi.fn()} />);
  const cur = btn("This conversation"); const sel = btn(/^Chat other/);
  expect([cur.getAttribute("aria-pressed"), cur.classList.contains("btn-primary"),
    sel.getAttribute("aria-pressed"), sel.getAttribute("data-selected")]).toEqual(["false", false, "true", "true"]);
  cleanup();

  const onClose = vi.fn();
  render(<ConversationPicker mode="conversations" threads={[thread("current")]} currentThreadId="current"
    selectedSourceId={null} busy loading={false} error={null}
    onSelect={vi.fn()} onNew={vi.fn()} onClose={onClose} onRetry={vi.fn()} />);
  fireEvent.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
  fireEvent.keyDown(screen.getByRole("dialog", { name: "Conversations" }), { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(2);
});
