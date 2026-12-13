// @vitest-environment jsdom
/**
 * JG-012 in the chat: a card's button asks for one action, whether its reply just arrived, is drawn
 * under the transcript or inside it, or came back from the server after a reload.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoachMessageExtras } from "@/components/CoachChat";
import CoachShell from "@/components/coach/CoachShell";
import ShellComposedCards from "@/components/coach/ShellComposedCards";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { CoachAction } from "@/lib/coach/actions";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { CoachMessageView } from "@/lib/coach/message-view";
import { composedMeal, FIRST, savedMessage, SECOND } from "../fixtures/composed-cards";

const THREAD = "4f1b1a2c-0000-4000-8000-000000000001";
const mocks = vi.hoisted(() => ({ applyCoachAction: vi.fn(), postTurn: vi.fn(), getThread: vi.fn() }));
vi.mock("@/lib/coach-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach-client")>(),
  fetchOlder: vi.fn(), getThread: mocks.getThread, postTurn: mocks.postTurn,
  readCache: () => ({ messages: [], actions: [] }), writeCache: vi.fn(),
}));
vi.mock("@/lib/coach/undo-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach/undo-client")>(), listCoachUndos: vi.fn(async () => []),
}));
vi.mock("@/lib/coach/apply-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach/apply-client")>(), applyCoachAction: mocks.applyCoachAction,
}));

const rice = composedMeal("Rice bowl");
const eggs = composedMeal("Egg wrap");

beforeEach(() => {
  unbindAccount(); bindAccount("user-1");
  mocks.applyCoachAction.mockReset().mockResolvedValue({ status: "applied", token: { kind: "log_meal" } });
});
afterEach(() => { cleanup(); mocks.postTurn.mockReset(); mocks.getThread.mockReset(); });

function shell(threadId: string | null, blocks: boolean) {
  cleanup();
  render(<CoachShell userId="user-1" threadId={threadId} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()}
    toolbar={(controls) => <button type="button" onClick={() => controls.sendText("ideas")}>Ask</button>}
    renderExtras={blocks ? (message, controls, messages, applyAction) => <CoachMessageExtras
      message={message as CoachMessageView} messages={messages as CoachMessageView[]}
      tz="America/Denver" onAttachment={controls.sendAttachment} onBlockStatus={controls.onBlockStatus}
      onSearchManually={vi.fn()} applyAction={applyAction} /> : undefined} />);
}
/** The reply as it arrives. */
async function live(message: CoachMessageView, composed: ComposedMeal[], blocks = true) {
  mocks.postTurn.mockResolvedValue({ threadId: THREAD, suggestions: [], actions: [], draft: null, deflected: false,
    toolsUsed: [], model: { provider: "gemini", modelId: "" }, messages: [message], composed });
  shell(null, blocks);
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  await screen.findAllByRole("button", { name: "Log it" });
}
/** The same thread read back from the server. */
async function reopened(message: CoachMessageView) {
  mocks.getThread.mockResolvedValue({ thread: { id: THREAD, title: null, kind: "chat", lastMessageAt: null },
    messages: [message], cleared: true });
  shell(THREAD, true);
  await screen.findAllByRole("button", { name: "Log it" });
}
async function tap(name: string, card = 0): Promise<string> {
  const before = mocks.applyCoachAction.mock.calls.length;
  fireEvent.click(screen.getAllByRole("button", { name })[card]);
  await waitFor(() => expect(mocks.applyCoachAction).toHaveBeenCalledTimes(before + 1));
  return (mocks.applyCoachAction.mock.lastCall![0] as CoachAction).actionId;
}

describe("a composed card in the chat", () => {
  it("asks for the same action after a reload", async () => {
    const message = savedMessage(FIRST, [rice, eggs], [rice, eggs]);
    await live(message, [rice, eggs]);
    const first = await tap("Log it", 1);
    await reopened(message);
    expect(await tap("Log it", 1)).toBe(first);
  });

  it("asks for the same action under the transcript and inside it", async () => {
    const message = savedMessage(FIRST, [eggs, rice], [rice]);
    await live(message, [eggs, rice], false);
    const under = await tap("Log it", 1);
    await reopened(message);
    expect(await tap("Log it")).toBe(under);
  });

  it("JG-012: gives one meal offered for two slots two actions, in the transcript and under it", async () => {
    const twice = [rice, { ...rice, slot: "meal-3" }];
    await live(savedMessage(FIRST, twice, twice), twice);
    expect(await tap("Log it", 0)).not.toBe(await tap("Log it", 0)); // the first one has left
    await live(savedMessage(SECOND, twice, twice), twice);
    expect(await tap("Save as recipe", 0)).not.toBe(await tap("Save as recipe", 0));
    // Only the second has a block, so the first keeps its card under the transcript.
    await live(savedMessage(FIRST, twice, [twice[1]]), twice);
    expect(screen.getAllByRole("button", { name: "Log it" })).toHaveLength(2);
  });

  it("gives two messages with the same meal two actions", async () => {
    await live(savedMessage(FIRST, [rice], [rice]), [rice]);
    const first = await tap("Log it");
    await live(savedMessage(SECOND, [rice], [rice]), [rice]);
    expect(await tap("Log it")).not.toBe(first);
    await live(savedMessage(FIRST, [rice]), [rice]);
    const footer = await tap("Log it");
    await live(savedMessage(SECOND, [rice]), [rice]);
    expect(await tap("Log it")).not.toBe(footer);
  });

  it("gives a card in the transcript and the other one under it two actions", async () => {
    // Only the second meal has a block: its place in the block is not its place in the reply.
    await live(savedMessage(FIRST, [eggs, rice], [rice]), [eggs, rice]);
    const inside = await tap("Log it", 0);
    expect(await tap("Log it", 0)).not.toBe(inside);
  });

  it("gives two buttons two actions, and the next card its own once the first has left", async () => {
    const message = savedMessage(FIRST, [rice, eggs]);
    await live(message, [rice, eggs]);
    const ids = [await tap("Log it"), await tap("Log it")]; // the second card moved up
    await live(message, [rice, eggs]);
    ids.push(await tap("Put it in Meal 2"));
    expect(new Set(ids).size).toBe(3);
  });

  it("never names a card after an older message when its own was not saved", () => {
    const actions: CoachAction[] = [];
    const reply = { ...savedMessage(FIRST, []), role: "assistant" as const };
    render(<ShellComposedCards composed={[{ ...rice, sourceMessageId: null, sourceIndex: 0 }]} messages={[reply]}
      blocksShown tz="UTC" onAction={(action) => actions.push(action)} />);
    fireEvent.click(screen.getByRole("button", { name: "Log it" }));
    expect(actions[0].actionId).not.toContain(FIRST);
  });
});
