// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CoachShell from "@/components/coach/CoachShell";
import { CoachMessageExtras } from "@/components/CoachChat";
import HistorySourceCards from "@/components/coach/HistorySourceCards";
import { asksAboutAnotherConversation } from "@/lib/coach/chat-state";
import { CoachError } from "@/lib/coach-client";

const mocks = vi.hoisted(() => ({ post: vi.fn(), readHistoryEvidence: vi.fn() }));
vi.mock("@/lib/coach-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/coach-client")>()),
  postTurn: mocks.post, readHistoryEvidence: mocks.readHistoryEvidence,
}));
afterEach(() => { cleanup(); mocks.post.mockReset(); mocks.readHistoryEvidence.mockReset(); });

const source = { id: "message-1", threadId: "thread-a", seq: 3, createdAt: "2026-09-20T12:00:00Z", title: "Old title" };
const send = (text: string) => act(() => window.dispatchEvent(new CustomEvent("coach:dock-submit", { detail: { text } })));
const shell = (props: Partial<React.ComponentProps<typeof CoachShell>> = {}) =>
  render(<CoachShell userId="u" threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()} {...props} />);

it("shows verified history citations, hides unavailable sources, and renders them on assistant messages", async () => {
  const verified = [{ ...source, title: "Breakfast notes", role: "user" as const, excerpt: "I ate oats after training." }];
  const readEvidence = vi.fn(async () => verified);
  const open = vi.fn();
  render(<HistorySourceCards sources={[source]} readEvidence={readEvidence} onOpenConversation={open} />);
  expect(screen.getByText("Checking sources…")).toBeTruthy();
  expect(await screen.findByText(/I ate oats after training/)).toBeTruthy();
  expect(screen.getByText(/Breakfast notes/)).toBeTruthy();
  expect(screen.getByText(/Historical conversation, not your current targets/)).toBeTruthy();
  expect(readEvidence).toHaveBeenCalledWith([source]);
  fireEvent.click(screen.getByRole("button", { name: "Open conversation" }));
  expect(open).toHaveBeenCalledWith("thread-a");
  cleanup();

  render(<HistorySourceCards sources={[source]} readEvidence={vi.fn(async () => [])} />);
  await waitFor(() => expect(screen.getByText(/Source no longer available/)).toBeTruthy());
  expect(screen.queryByText("Old title")).toBeNull();
  expect(screen.queryByRole("button", { name: "Open conversation" })).toBeNull();
  cleanup();

  mocks.readHistoryEvidence.mockResolvedValue(verified);
  const open2 = vi.fn();
  render(<CoachMessageExtras message={{ id: "reply-1", role: "assistant", content: "You mentioned oats.", seq: 4,
    createdAt: "2026-09-20T12:01:00Z", historySources: [source] }} messages={[]} tz="UTC"
    onAttachment={vi.fn()} onSearchManually={vi.fn()} onBlockStatus={vi.fn()} onOpenConversation={open2} />);
  expect(await screen.findByText(/I ate oats after training/)).toBeTruthy();
  expect(mocks.readHistoryEvidence).toHaveBeenCalledWith([source]);
  fireEvent.click(screen.getByRole("button", { name: "Open conversation" }));
  expect(open2).toHaveBeenCalledWith("thread-a");
});

it("opens explicit source choice for another-chat questions instead of posting", () => {
  const openSource = vi.fn();
  shell({ onOpenHistorySource: openSource });
  send("What did I say in another conversation?");
  expect(openSource).toHaveBeenCalledOnce();
  expect(mocks.post).not.toHaveBeenCalled();
  expect(asksAboutAnotherConversation("What about this conversation?")).toBe(false);
});

it("sends selected source, locks changing while busy, retries same ID, and clears on success", async () => {
  mocks.post.mockReturnValue(new Promise(() => {}));
  shell({ historySourceThreadId: "source-thread", historySourceTitle: "Breakfast notes",
    onOpenHistorySource: vi.fn(), onClearHistorySource: vi.fn() });
  expect(screen.getByText(/Using Breakfast notes/)).toBeTruthy();
  send("What did I say about breakfast?");
  await waitFor(() => expect(mocks.post).toHaveBeenCalledWith(expect.objectContaining({
    text: "What did I say about breakfast?", historySourceThreadId: "source-thread" }), expect.anything()));
  expect(screen.getByRole("button", { name: "Ask from history" }).hasAttribute("disabled")).toBe(true);
  cleanup();

  mocks.post.mockReset().mockRejectedValueOnce(new Error("network lost")).mockResolvedValueOnce({
    threadId: "saved-thread", suggestions: [], actions: [], draft: null, deflected: false, toolsUsed: [],
    model: { provider: "gemini", modelId: "" }, messages: [
      { id: "saved-user", role: "user", content: "What did I pack?", seq: 1 },
      { id: "saved-reply", role: "assistant", content: "You packed mango.", seq: 2 }] });
  const clear = vi.fn();
  shell({ historySourceThreadId: "source-thread", onOpenHistorySource: vi.fn(), onClearHistorySource: clear });
  send("What did I pack?");
  await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy());
  expect(clear).not.toHaveBeenCalled();
  expect(screen.getByText(/This reply may have saved/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
  expect(mocks.post.mock.calls[1][0].messageId).toBe(mocks.post.mock.calls[0][0].messageId);
  expect(mocks.post.mock.calls[1][0].historySourceThreadId).toBe("source-thread");
  await waitFor(() => expect(clear).toHaveBeenCalledOnce());
});

it("blocks a new first-turn send after 503 while keeping the original retry ID", async () => {
  mocks.post.mockRejectedValueOnce(new CoachError(503, "timeout", "Reply still settling.")).mockReturnValueOnce(new Promise(() => {}));
  shell();
  send("Help me plan breakfast");
  await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy());
  send("A different first turn");
  expect(mocks.post).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(2));
  expect(mocks.post.mock.calls[1][0]).toMatchObject({ messageId: mocks.post.mock.calls[0][0].messageId,
    threadId: null, text: "Help me plan breakfast" });
});
