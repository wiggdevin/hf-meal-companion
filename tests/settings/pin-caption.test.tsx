// @vitest-environment jsdom
/**
 * Browser walk 2026-12-08 E2E-5: after "+" on the rest day, Settings said "Changed today — your plan
 * was 2,480", and 2,480 was the new pinned number. The caption read the server's resolved target,
 * which already includes the pin. It names the plan without the pins: the revision's own inputs
 * derived again with no pin.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { TargetsResponse } from "@/lib/api-types";
import { deriveTargetRevision } from "@/lib/profile/derive";
import { formatKcal, todayIso } from "@/lib/settings/date";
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
const derive = (settings: Settings) => deriveTargetRevision({ settings, latestWeighInKg: null,
  today: todayIso(), trainingWeekdays: settings.trainingWeekdays ?? [] });

describe("the Settings pin caption (browser walk E2E-5)", () => {
  it("names the plan without the pin, not the pinned number", async () => {
    const plan = derive(profile);
    const pinnedRest = plan.rest.kcal + 100;
    const pinnedProtein = plan.training.protein + 20;
    const settings = { ...profile, restKcal: pinnedRest, proteinG: pinnedProtein,
      changedAt: new Date().toISOString() };
    const revision = { ...derive(settings), id: "target-2" };
    // The server's numbers carry both pins; the caption must not echo them.
    expect(revision.rest.kcal).not.toBe(plan.rest.kcal);
    expect(revision.training.protein).toBe(pinnedProtein);
    state.store = { settings } as unknown as Store;
    state.target = { id: "target-2", mode: "grams", raisedToFloor: false,
      resolved: { training: revision.training, rest: revision.rest }, revision } satisfies TargetsResponse;

    const { useSettingsController } = await import("@/components/settings/use-settings-controller");
    const { result } = renderHook(() => useSettingsController());
    await waitFor(() => expect(result.current?.targetsStatus).toBe("ready"));

    expect(result.current!.restCaption)
      .toBe(`Changed today — your plan was ${formatKcal(plan.rest.kcal)}.`);
    expect(result.current!.proteinCaption)
      .toBe(`Changed today — your plan was ${plan.training.protein} g.`);
    expect(result.current!.trainingCaption).toBeNull();
  });
});
