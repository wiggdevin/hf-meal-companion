/**
 * F-119 (review BLOCK 3): a Favored mark the server cleared is re-checked when it applies. If the
 * food is on Avoid by then, an unconfirmed mark writes nothing and goes back to the user as a
 * proposal. Ported from the review's repro: the real dispatcher and food-list binding, with
 * persistence mocked. No real writes.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import { applyCoachAction } from "@/lib/coach/apply-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { CoachAction } from "@/lib/coach/actions";

const mocks = vi.hoisted(() => ({
  currentPrefStatus: vi.fn(), readFoodMembership: vi.fn(), setFoodMembership: vi.fn(),
  startRecording: vi.fn(),
}));
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/foods/prefs-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/foods/prefs-client")>(),
  currentPrefStatus: mocks.currentPrefStatus,
  readFoodMembership: mocks.readFoodMembership,
  reserveFoodMembershipIntent: () => ({ rev: 1 }),
  raiseFoodMembershipIntent: (intent: unknown) => intent,
  readServerMembershipRev: async () => 1,
  isLatestFoodMembershipIntent: () => true,
  setFoodMembership: mocks.setFoodMembership,
}));
vi.mock("@/lib/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/store")>(),
  getFoods: () => ({}),
}));
vi.mock("@/lib/coach/undo-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach/undo-client")>(),
  startRecording: mocks.startRecording,
}));

const rice: CoachAction = {
  kind: "add_to_eats", actionId: "stale-favor", verdict: "allowed", flagged: [],
  name: "Rice, white, cooked", foodRefId: "11111111-1111-4111-8111-111111111111",
  catalogFoodRevisionId: 1, kcalPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3,
};

beforeEach(() => {
  vi.clearAllMocks();
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
  });
  unbindAccount(); bindAccount("synthetic-user");
  mocks.setFoodMembership.mockResolvedValue(null);
});

describe("an unconfirmed Favored mark never lifts a current Avoid mark", () => {
  it.each([
    ["the server row", { status: "avoid", note: null }, undefined],
    ["this device's latest mark", null, { status: "avoid", note: null, rev: 1 }],
  ])("Avoid in %s: nothing is written and the user is asked", async (_where, row, local) => {
    mocks.currentPrefStatus.mockResolvedValue(row);
    mocks.readFoodMembership.mockReturnValue(local);
    const result = await applyCoachAction({ ...rice, actionId: `stale-${_where}` }, { owner: "synthetic-user", rules: STAMP, tz: "UTC" });
    expect(mocks.setFoodMembership).not.toHaveBeenCalled();
    expect(result).toEqual({ status: "failed", askConfirm: true,
      reason: "Rice, white, cooked is on your Avoid list now." });
  });

  it("after the user's Confirm, the mark is written once", async () => {
    mocks.currentPrefStatus.mockResolvedValue({ status: "avoid", note: null });
    mocks.readFoodMembership.mockReturnValue({ status: "avoid", note: null, rev: 1 });
    const result = await applyCoachAction({ ...rice, actionId: "confirmed-favor" }, { owner: "synthetic-user", rules: STAMP, tz: "UTC", confirmed: true });
    expect(result.status).toBe("applied");
    expect(mocks.setFoodMembership).toHaveBeenCalledOnce();
  });

  it("a food not on Avoid is written at once, as before", async () => {
    mocks.currentPrefStatus.mockResolvedValue(null);
    mocks.readFoodMembership.mockReturnValue(undefined);
    const result = await applyCoachAction({ ...rice, actionId: "plain-favor" }, { owner: "synthetic-user", rules: STAMP, tz: "UTC" });
    expect(result.status).toBe("applied");
    expect(mocks.setFoodMembership).toHaveBeenCalledOnce();
  });
});
