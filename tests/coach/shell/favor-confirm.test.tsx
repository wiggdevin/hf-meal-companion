// @vitest-environment jsdom
/** JG-001/JG-002: Favor on Avoid asks Confirm; changed/unreadable rules stop both Favor and Confirm. */
import { cleanup, configure, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CoachTurnResponse } from "@/lib/coach/types";
import type { FoodSearchBlockV1 } from "@/lib/coach/ui-blocks";
import { STAMP } from "../fixtures/rules-stamp";
import { bindTestAccount, btn, findBtn, findTap, makeTurn, noBtn, renderShell, resetFns } from "./_w4c3_shell_harness";
configure({ asyncUtilTimeout: 5000 }); // A busy machine needs more than the one second of the default.
const mocks = vi.hoisted(() => ({
  postTurn: vi.fn(), setFoodMembership: vi.fn(), rulesVersion: 4 as number | null, status: "avoid" as "avoid" | null,
}));
vi.mock("@/lib/coach-client", async (o) => ({
  ...await o<typeof import("@/lib/coach-client")>(), fetchOlder: vi.fn(), getThread: vi.fn(),
  postTurn: mocks.postTurn, readCache: () => ({ messages: [], actions: [] }), writeCache: vi.fn(),
}));
// `fetch` never answers here, so the read of the day on the phone would hold every tap for its full second.
vi.mock("@/lib/coach/shown-day-client", () => ({ readShownDay: async () => undefined }));
vi.mock("@/lib/foods/world/rules-version-client", () => ({ readRulesState: async () => mocks.rulesVersion === null ? null
  : { token: { rulesVersion: mocks.rulesVersion, evidenceVersion: 9 }, world: "open", ruleBoundaryAt: null } }));
vi.mock("@/lib/foods/prefs-client", async (o) => ({
  ...await o<typeof import("@/lib/foods/prefs-client")>(),
  currentPrefStatus: vi.fn(async () => mocks.status && { status: mocks.status, note: null }),
  readServerMembershipRev: vi.fn(async () => null), setFoodMembership: mocks.setFoodMembership,
}));
const search: FoodSearchBlockV1 = { kind: "food_search", v: 1, id: "s-1", query: "salmon", intent: "eats", truncated: false,
  results: [{ foodRefId: "11111111-1111-4111-8111-111111111111", revisionId: "71",
    name: "Salmon, cooked", kcalPer100g: 200, status: "avoid", blocked: true, favor: "avoid" }] };
const turn = makeTurn({ rules: STAMP,
  messages: [{ id: "assistant-2", role: "assistant", content: "Found it", seq: 2, blocks: [search] }] });
const cleared = (): CoachTurnResponse => ({ ...turn, messages: [{ ...turn.messages[0],
  blocks: [{ ...search, results: [{ ...search.results[0], status: "neutral", blocked: false, favor: "allowed" }] }] }] });
const unstamp = ({ rules: _r, ...rest }: CoachTurnResponse): CoachTurnResponse => rest;
const CHANGED = /Your food rules or the food data changed since this was suggested, so nothing was saved/;
const ask = (res: CoachTurnResponse) => {
  mocks.postTurn.mockResolvedValue(res); renderShell({ ask: "favor salmon", extras: true, clickAsk: true });
};
beforeEach(() => {
  bindTestAccount(); vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  Object.assign(mocks, { rulesVersion: 4, status: "avoid" }); mocks.setFoodMembership.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetFns(mocks.postTurn, mocks.setFoodMembership); });
it.each([["stamped", turn], ["unstamped", unstamp(turn)]])("favors Avoid only after Confirm (%s)", async (label, res) => {
  ask(res); await findTap("Favor"); const confirm = await findBtn("Confirm");
  if (label === "stamped") { expect(btn("Dismiss")).toBeTruthy(); expect(mocks.setFoodMembership).not.toHaveBeenCalled(); }
  fireEvent.click(confirm); await waitFor(() => expect(mocks.setFoodMembership).toHaveBeenCalledOnce());
  expect(mocks.setFoodMembership.mock.calls[0].slice(0, 2)).toEqual(["Salmon, cooked", "eats"]);
});
it("never confirms past a rule that changed since the answer", async () => {
  ask(turn); await findTap("Favor"); const confirm = await findBtn("Confirm");
  mocks.rulesVersion = 5; fireEvent.click(confirm);
  expect((await screen.findAllByText(CHANGED)).length).toBeGreaterThan(0);
  expect(mocks.setFoodMembership).not.toHaveBeenCalled();
});
it.each([["changed", 5, CHANGED], ["cannot be read", null, /I can’t check your food rules right now/]] as const)(
  "stops the search card's Favor when rules %s", async (_how, version, says) => {
    mocks.status = null; ask(cleared()); const favor = await findBtn("Favor");
    mocks.rulesVersion = version; fireEvent.click(favor);
    expect((await screen.findAllByText(says)).length).toBeGreaterThan(0);
    expect(mocks.setFoodMembership).not.toHaveBeenCalled();
  });
it.each([["rules stand", cleared()], ["unstamped answer", unstamp(cleared())]])(
  "favors a cleared food in one tap (%s)", async (_label, res) => {
    mocks.status = null; ask(res); await findTap("Favor");
    await waitFor(() => expect(mocks.setFoodMembership).toHaveBeenCalledOnce()); noBtn("Confirm");
  });
