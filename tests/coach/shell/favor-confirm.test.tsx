// @vitest-environment jsdom

/**
 * JG-001, JG-002, whole screen: Favor on an Avoid row → a proposal card → Confirm → one mark. Confirm
 * lifts the person's own Avoid mark only: a rule or allergy changed since the answer stops both the
 * search card's Favor and a confirmed `add_to_eats`.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { STAMP } from "../fixtures/rules-stamp";
import { CoachMessageExtras } from "@/components/CoachChat";
import CoachShell from "@/components/coach/CoachShell";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { CoachMessageView } from "@/lib/coach/message-view";
import type { CoachTurnResponse } from "@/lib/coach/types";
import type { FoodSearchBlockV1 } from "@/lib/coach/ui-blocks";

const mocks = vi.hoisted(() => ({ postTurn: vi.fn(), setFoodMembership: vi.fn(),
  rulesVersion: 4 as number | null, status: "avoid" as "avoid" | null }));

vi.mock("@/lib/coach-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach-client")>(),
  fetchOlder: vi.fn(), getThread: vi.fn(), postTurn: mocks.postTurn,
  readCache: () => ({ messages: [], actions: [] }), writeCache: vi.fn(),
}));
vi.mock("@/lib/foods/world/rules-version-client", () => ({
  readRulesState: async () => mocks.rulesVersion === null ? null
    : { token: { rulesVersion: mocks.rulesVersion, evidenceVersion: 9 }, world: "open", ruleBoundaryAt: null },
}));
vi.mock("@/lib/foods/prefs-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/foods/prefs-client")>(),
  currentPrefStatus: vi.fn(async () => mocks.status && { status: mocks.status, note: null }),
  readServerMembershipRev: vi.fn(async () => null),
  setFoodMembership: mocks.setFoodMembership,
}));

const search: FoodSearchBlockV1 = { kind: "food_search", v: 1, id: "s-1", query: "salmon", intent: "eats",
  truncated: false, results: [{ foodRefId: "11111111-1111-4111-8111-111111111111", revisionId: "71",
    name: "Salmon, cooked", kcalPer100g: 200, status: "avoid", blocked: true, favor: "avoid" }] };
const turn: CoachTurnResponse = { rules: STAMP,
  threadId: "4f1b1a2c-0000-4000-8000-000000000001", suggestions: [], actions: [], draft: null,
  deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "" },
  messages: [{ id: "assistant-2", role: "assistant", content: "Found it", seq: 2, blocks: [search] }],
};

beforeEach(() => {
  unbindAccount(); bindAccount("user-1");
  // The undo record is the only request here; it never answers.
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  mocks.postTurn.mockResolvedValue(turn);
  Object.assign(mocks, { rulesVersion: 4, status: "avoid" });
  mocks.setFoodMembership.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); mocks.postTurn.mockReset(); mocks.setFoodMembership.mockReset(); });

function ask(): void {
  render(<CoachShell userId="user-1" threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()}
    toolbar={(controls) => <button type="button" onClick={() => controls.sendText("favor salmon")}>Ask</button>}
    renderExtras={(message, controls, messages, applyAction, _sendText, rules) => <CoachMessageExtras
      message={message as CoachMessageView} messages={messages as CoachMessageView[]}
      tz="America/Denver" onAttachment={controls.sendAttachment} rules={rules}
      onBlockStatus={controls.onBlockStatus} onSearchManually={vi.fn()} applyAction={applyAction} />} />);
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
}
const CHANGED = /Your food rules or the food data changed since this was suggested, so nothing was saved/;
/** The search row as the server cleared it: not on Avoid, no rule against it. */
const cleared = (): CoachTurnResponse => ({ ...turn, messages: [{ ...turn.messages[0],
  blocks: [{ ...search, results: [{ ...search.results[0], status: "neutral", blocked: false, favor: "allowed" }] }] }] });

it("favors a food on Avoid only after the person taps Confirm", async () => {
  ask();
  fireEvent.click(await screen.findByRole("button", { name: "Favor" }));

  const confirm = await screen.findByRole("button", { name: "Confirm" });
  expect(screen.getByRole("button", { name: "Dismiss" })).toBeTruthy();
  expect(mocks.setFoodMembership).not.toHaveBeenCalled();

  fireEvent.click(confirm);
  await waitFor(() => expect(mocks.setFoodMembership).toHaveBeenCalledOnce());
  expect(mocks.setFoodMembership.mock.calls[0].slice(0, 2)).toEqual(["Salmon, cooked", "eats"]);
});

it("never confirms past a rule that changed since the answer", async () => {
  ask();
  fireEvent.click(await screen.findByRole("button", { name: "Favor" }));
  const confirm = await screen.findByRole("button", { name: "Confirm" });
  mocks.rulesVersion = 5;
  fireEvent.click(confirm);
  expect((await screen.findAllByText(CHANGED)).length).toBeGreaterThan(0);
  expect(mocks.setFoodMembership).not.toHaveBeenCalled();
});

it.each([["changed", 5, CHANGED], ["cannot be read", null, /I can’t check your food rules right now/]] as const)(
  "stops the search card's own Favor when the rules %s", async (_how, version, says) => {
    mocks.status = null;
    mocks.postTurn.mockResolvedValue(cleared());
    ask();
    const favor = await screen.findByRole("button", { name: "Favor" });
    mocks.rulesVersion = version;
    fireEvent.click(favor);
    expect((await screen.findAllByText(says)).length).toBeGreaterThan(0);
    expect(mocks.setFoodMembership).not.toHaveBeenCalled();
  });

it("favors a cleared food in one tap while the rules stand", async () => {
  mocks.status = null;
  mocks.postTurn.mockResolvedValue(cleared());
  ask();
  fireEvent.click(await screen.findByRole("button", { name: "Favor" }));
  await waitFor(() => expect(mocks.setFoodMembership).toHaveBeenCalledOnce());
  expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
});

// The server stamps no answer that only searches or marks a food Favored (lib/server/rules-stamp.ts).
it("favors a cleared food from an answer that carries no stamp, as real food searches do", async () => {
  mocks.status = null;
  const { rules: _stamp, ...unstamped } = cleared();
  mocks.postTurn.mockResolvedValue(unstamped);
  ask();
  fireEvent.click(await screen.findByRole("button", { name: "Favor" }));
  await waitFor(() => expect(mocks.setFoodMembership).toHaveBeenCalledOnce());
});

it("confirms a food off Avoid from an answer that carries no stamp", async () => {
  const { rules: _stamp, ...unstamped } = turn;
  mocks.postTurn.mockResolvedValue(unstamped);
  ask();
  fireEvent.click(await screen.findByRole("button", { name: "Favor" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(mocks.setFoodMembership).toHaveBeenCalledOnce());
});
