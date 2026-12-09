// @vitest-environment jsdom
/**
 * Browser walk 2026-12-08 E2E-5: after "+" on the rest day, Settings said "Changed today — your plan
 * was 2,480", and 2,480 was the new pinned number. The caption read the server's resolved target,
 * which already includes the pin. The server sends no unpinned baseline, and a number derived again
 * on the phone misses the server's safety adjustments (a kidney hold takes standard protein; review
 * of PR #300). So the caption says the number is the user's own and names no plan number.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { TargetsResponse } from "@/lib/api-types";
import { deriveTargetRevision } from "@/lib/profile/derive";
import type { TargetEligibility } from "@/lib/profile/rate-eligibility";
import { todayIso } from "@/lib/settings/date";
import { defaultSettings } from "@/lib/store";
import type { Settings, Store } from "@/lib/types";

const state = vi.hoisted(() => ({ store: null as unknown as Store, target: null as unknown }));
vi.mock("@/lib/store", async (original) => ({
  ...(await original<typeof import("@/lib/store")>()),
  loadStore: () => state.store,
  saveStore: (next: Store) => { state.store = next; },
  saveStoreFor: (_h: unknown, next: Store) => { state.store = next; },
}));
vi.mock("@/lib/targets/client", () => ({ fetchTargetState: async () => ({ target: state.target }) }));
vi.mock("@/lib/health-client", () => ({ fetchDaily: async () => ({ days: [] }) }));
vi.mock("@/lib/device/account", async (original) => ({
  ...(await original<typeof import("@/lib/device/account")>()),
  currentAccountOrNull: () => null,
}));
vi.mock("@/lib/profile/taste-enabled-client", () => ({ readTasteChipsEnabled: async () => "disabled" }));

afterEach(cleanup);

const profile: Settings = { ...defaultSettings(), sex: "male", birthYear: 1990, heightCm: 180,
  weightKg: 81.6, activityLevel: "moderate", goal: "maintain", goalRateBpWeek: 0,
  trainingWeekdays: [1, 3, 5] };
const derive = (settings: Settings, eligibility?: TargetEligibility) => deriveTargetRevision({
  settings, latestWeighInKg: null, today: todayIso(), trainingWeekdays: settings.trainingWeekdays ?? [],
  eligibility });

async function captions(settings: Settings, eligibility?: TargetEligibility) {
  const revision = { ...derive(settings, eligibility), id: "target-2" };
  state.store = { settings } as unknown as Store;
  state.target = { id: "target-2", mode: "grams", raisedToFloor: false,
    resolved: { training: revision.training, rest: revision.rest }, revision } satisfies TargetsResponse;
  const { useSettingsController } = await import("@/components/settings/use-settings-controller");
  const { result } = renderHook(() => useSettingsController());
  await waitFor(() => expect(result.current?.targetsStatus).toBe("ready"));
  const { trainingCaption, restCaption, proteinCaption } = result.current!;
  return { trainingCaption, restCaption, proteinCaption };
}

describe("the Settings pin caption (browser walk E2E-5)", () => {
  it("never shows the pinned number as the plan", async () => {
    const plan = derive(profile);
    const settings = { ...profile, restKcal: plan.rest.kcal + 100, proteinG: plan.training.protein + 20,
      changedAt: new Date().toISOString() };

    expect(await captions(settings)).toEqual({
      trainingCaption: null, restCaption: "Changed today by you.", proteinCaption: "Changed today by you.",
    });
  });

  it("names no plan number during a kidney hold, where the phone cannot rebuild the server's", async () => {
    const hold: TargetEligibility = { holds: ["kidney"], minor: false };
    const plan = derive(profile, hold);
    const settings = { ...profile, proteinG: plan.training.protein - 10 };

    expect(await captions(settings, hold)).toEqual({
      trainingCaption: null, restCaption: null, proteinCaption: "Pinned by you.",
    });
  });
});
