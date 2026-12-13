// @vitest-environment jsdom
/**
 * Whole screen: the food search card the real server turn builds, through the real chat shell.
 * One tap on Favor for a food the server cleared must queue the mark.
 */
import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { searchCardFavor } from "../fixtures/jados-favor-turn";
import { freshPhone } from "../fixtures/jados-phone";
import { CoachMessageExtras } from "@/components/CoachChat";
import CoachShell from "@/components/coach/CoachShell";
import type { CoachMessageView } from "@/lib/coach/message-view";
import { allOps } from "@/lib/sync/idb";
import { TEST_USER } from "@/tests/helpers/account";

const mocks = vi.hoisted(() => ({ postTurn: vi.fn() }));
vi.mock("@/lib/coach-client", async (original) => ({
  ...await original<typeof import("@/lib/coach-client")>(), fetchOlder: vi.fn(), getThread: vi.fn(),
  postTurn: mocks.postTurn, readCache: () => ({ messages: [], actions: [] }), writeCache: vi.fn(),
}));
vi.mock("@/lib/coach/suggest-policy", async (original) => ({
  ...await original<typeof import("@/lib/coach/suggest-policy")>(),
  loadSuggestionEvidence: (await import("../fixtures/read-evidence")).clearEvidence,
}));
vi.mock("@/lib/server/catalog-names", () => ({ sameNameRefIds: async () => [] }));
vi.mock("@/lib/supabase/client", () => {
  const chain: Record<string, unknown> = { select: () => chain, eq: () => chain,
    maybeSingle: async () => ({ data: null, error: null }) };
  return { browserClient: () => ({ from: () => chain }) };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

// A search answer carries no rules stamp, and the card's Favor refuses without one.
it.fails("JG-014: one tap on Favor in the food search saves the mark", async () => {
  vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", "");
  const h = await freshPhone();
  const { result } = await searchCardFavor();
  expect(result.messages.at(-1)?.blocks).toMatchObject([{ kind: "food_search", intent: "eats",
    results: [{ status: "neutral", blocked: false, favor: "allowed" }] }]);
  expect(result.rules ?? null).toBeNull();
  mocks.postTurn.mockResolvedValue(result);
  render(<CoachShell userId={TEST_USER} threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()}
    toolbar={(controls) => <button type="button" onClick={() => controls.sendText("favor salmon")}>Ask</button>}
    renderExtras={(message, controls, messages, applyAction, _sendText, rules) => <CoachMessageExtras
      message={message as CoachMessageView} messages={messages as CoachMessageView[]}
      tz="UTC" onAttachment={controls.sendAttachment} rules={rules}
      onBlockStatus={controls.onBlockStatus} onSearchManually={vi.fn()} applyAction={applyAction} />} />);
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  fireEvent.click(await screen.findByRole("button", { name: "Favor" }));
  await waitFor(async () => expect((await allOps(h)).map((op) => [op.entity, (op.payload as { status?: string }).status]))
    .toEqual([["food_membership", "eats"]]));
});
