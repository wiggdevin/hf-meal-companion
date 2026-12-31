import { beforeEach, describe, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import { applyCoachAction } from "@/lib/coach/apply-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { CoachAction } from "@/lib/coach/actions";
import { stubLocalStorage } from "@/tests/coach/_w4c1_helpers";

const mocks = vi.hoisted(() => ({
  currentPrefStatus: vi.fn(), readFoodMembership: vi.fn(), setFoodMembership: vi.fn(), startRecording: vi.fn(),
}));
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/foods/prefs-client", async (orig) => ({
  ...await orig<typeof import("@/lib/foods/prefs-client")>(),
  currentPrefStatus: mocks.currentPrefStatus, readFoodMembership: mocks.readFoodMembership,
  reserveFoodMembershipIntent: () => ({ rev: 1 }), raiseFoodMembershipIntent: (intent: unknown) => intent,
  readServerMembershipRev: async () => 1, isLatestFoodMembershipIntent: () => true,
  setFoodMembership: mocks.setFoodMembership,
}));
vi.mock("@/lib/store", async (orig) => ({ ...await orig<typeof import("@/lib/store")>(), getFoods: () => ({}) }));
vi.mock("@/lib/coach/undo-client", async (orig) => ({
  ...await orig<typeof import("@/lib/coach/undo-client")>(), startRecording: mocks.startRecording,
}));

const rice: CoachAction = {
  kind: "add_to_eats", actionId: "stale-favor", verdict: "allowed", flagged: [], name: "Rice, white, cooked",
  foodRefId: "11111111-1111-4111-8111-111111111111", catalogFoodRevisionId: 1,
  kcalPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3,
};
const ctx = (confirmed?: boolean) => ({ owner: "synthetic-user", rules: STAMP, tz: "UTC", ...(confirmed ? { confirmed } : {}) });
beforeEach(() => {
  vi.clearAllMocks(); stubLocalStorage(); unbindAccount(); bindAccount("synthetic-user");
  mocks.setFoodMembership.mockResolvedValue(null);
});

describe("an unconfirmed Favored mark never lifts a current Avoid mark", () => {
  it.each([
    ["server row", { status: "avoid", note: null }, undefined, false, false,
      { status: "failed", askConfirm: true, reason: "Rice, white, cooked is on your Avoid list now." }],
    ["device mark", null, { status: "avoid", note: null, rev: 1 }, false, false,
      { status: "failed", askConfirm: true, reason: "Rice, white, cooked is on your Avoid list now." }],
    ["confirmed-favor", { status: "avoid", note: null }, { status: "avoid", note: null, rev: 1 }, true, true,
      { status: "applied" }],
    ["plain-favor", null, undefined, false, true, { status: "applied" }],
  ])("%s", async (id, row, local, confirmed, wrote, expected) => {
    mocks.currentPrefStatus.mockResolvedValue(row); mocks.readFoodMembership.mockImplementation((_user: string, name: string) => name === rice.name ? local : undefined);
    expect(await applyCoachAction({ ...rice, actionId: id }, ctx(confirmed))).toMatchObject(expected);
    expect(mocks.setFoodMembership).toHaveBeenCalledTimes(wrote ? 1 : 0);
  });
});
