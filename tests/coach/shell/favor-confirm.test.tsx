// @vitest-environment jsdom

/** JG-001, whole screen: Favor on an Avoid row → a proposal card → Confirm → one mark. */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CoachMessageExtras } from "@/components/CoachChat";
import CoachShell from "@/components/coach/CoachShell";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { CoachMessageView } from "@/lib/coach/message-view";
import type { CoachTurnResponse } from "@/lib/coach/types";
import type { FoodSearchBlockV1 } from "@/lib/coach/ui-blocks";

const mocks = vi.hoisted(() => ({ postTurn: vi.fn(), setFoodMembership: vi.fn() }));

vi.mock("@/lib/coach-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach-client")>(),
  fetchOlder: vi.fn(), getThread: vi.fn(), postTurn: mocks.postTurn,
  readCache: () => ({ messages: [], actions: [] }), writeCache: vi.fn(),
}));
vi.mock("@/lib/foods/world/rules-version-client", () => ({ readRulesState: async () => null }));
vi.mock("@/lib/foods/prefs-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/foods/prefs-client")>(),
  currentPrefStatus: vi.fn(async () => ({ status: "avoid", note: null })),
  readServerMembershipRev: vi.fn(async () => null),
  setFoodMembership: mocks.setFoodMembership,
}));

const search: FoodSearchBlockV1 = { kind: "food_search", v: 1, id: "s-1", query: "salmon", intent: "eats",
  truncated: false, results: [{ foodRefId: "11111111-1111-4111-8111-111111111111", revisionId: "71",
    name: "Salmon, cooked", kcalPer100g: 200, status: "avoid", blocked: true, favor: "avoid" }] };
const turn: CoachTurnResponse = {
  threadId: "4f1b1a2c-0000-4000-8000-000000000001", suggestions: [], actions: [], draft: null,
  deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "" },
  messages: [{ id: "assistant-2", role: "assistant", content: "Found it", seq: 2, blocks: [search] }],
};

beforeEach(() => {
  unbindAccount(); bindAccount("user-1");
  // The undo record is the only request here; it never answers.
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  mocks.postTurn.mockResolvedValue(turn);
  mocks.setFoodMembership.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); mocks.postTurn.mockReset(); mocks.setFoodMembership.mockReset(); });

it("favors a food on Avoid only after the person taps Confirm", async () => {
  render(<CoachShell userId="user-1" threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()}
    toolbar={(controls) => <button type="button" onClick={() => controls.sendText("favor salmon")}>Ask</button>}
    renderExtras={(message, controls, messages, applyAction) => <CoachMessageExtras
      message={message as CoachMessageView} messages={messages as CoachMessageView[]}
      tz="America/Denver" onAttachment={controls.sendAttachment}
      onBlockStatus={controls.onBlockStatus} onSearchManually={vi.fn()} applyAction={applyAction} />} />);
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  fireEvent.click(await screen.findByRole("button", { name: "Favor" }));

  const confirm = await screen.findByRole("button", { name: "Confirm" });
  expect(screen.getByRole("button", { name: "Dismiss" })).toBeTruthy();
  expect(mocks.setFoodMembership).not.toHaveBeenCalled();

  fireEvent.click(confirm);
  await waitFor(() => expect(mocks.setFoodMembership).toHaveBeenCalledOnce());
  expect(mocks.setFoodMembership.mock.calls[0].slice(0, 2)).toEqual(["Salmon, cooked", "eats"]);
});
