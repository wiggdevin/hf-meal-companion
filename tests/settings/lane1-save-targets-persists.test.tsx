// @vitest-environment jsdom
/** Saving targets in Settings mirrors the server revision locally and tells Today and Week. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { defaultSettings } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { Store, TargetRevision } from "@/lib/types";

const state = vi.hoisted(() => ({ store: null as unknown as Store }));
vi.mock("@/lib/store", async (original) => ({
  ...(await original<typeof import("@/lib/store")>()),
  loadStore: () => state.store,
  saveStore: (next: Store) => { state.store = next; },
  saveStoreFor: (_h: unknown, next: Store) => { state.store = next; },
}));
vi.mock("@/lib/coach/apply-profile", () => ({
  applySetTargets: async () => ({ ok: true }), applyUpdateProfile: async () => ({ ok: true }),
  syncProfileSettings: async () => {},
}));
vi.mock("@/lib/health-client", () => ({ fetchDaily: async () => ({ days: [] }) }));
vi.mock("@/lib/targets/client", () => ({ fetchTargetState: async () => ({ status: "needs_profile", target: null }) }));
const acct = vi.hoisted(() => ({ h: null as unknown, current: true }));
const posted = vi.hoisted(() => ({ result: null as unknown }));
vi.mock("@/lib/estimator-client", async (original) => ({
  ...(await original<typeof import("@/lib/estimator-client")>()),
  postTargets: async () => posted.result,
}));
vi.mock("@/lib/device/account", async (original) => ({
  ...(await original<typeof import("@/lib/device/account")>()),
  currentAccountOrNull: () => acct.h,
  isCurrent: () => acct.current,
}));
vi.mock("@/lib/profile/cuisines-client", () => ({ savePlaceSetting: async () => {} }));
vi.mock("@/lib/profile/taste-enabled-client", () => ({ readTasteChipsEnabled: async () => "disabled" }));

const rev = (id: string, effectiveFrom: string, kcal: number): TargetRevision => ({
  id, revision: 2, source: "manual", effectiveFrom,
  training: { kcal, protein: 120, carbs: 228, fat: 80 },
  rest: { kcal: kcal - 300, protein: 120, carbs: 153, fat: 80 },
  pins: { trainingKcal: null, restKcal: null, proteinG: null },
  inputs: { effectiveDate: effectiveFrom, weightKg: 60, weightSource: "weigh-in",
    trainingWeekdays: [1], activity: "moderate", goal: "recomp", formulaName: "profile-energy-v1" },
}) as TargetRevision;
const response = (revision: TargetRevision) => ({ id: revision.id, mode: "grams", raisedToFloor: false,
  resolved: { training: revision.training, rest: revision.rest }, revision });
const request = { mode: "grams", effectiveFrom: "2020-01-01", kcalTrain: 2400, kcalRest: 2100 } as never;

afterEach(cleanup);

async function save(result: unknown) {
  acct.h = null; acct.current = true;
  state.store = { settings: defaultSettings() } as unknown as Store;
  posted.result = result;
  const { useSettingsController } = await import("@/components/settings/use-settings-controller");
  const hook = renderHook(() => useSettingsController());
  await waitFor(() => expect(hook.result.current).not.toBeNull());
  const synced = vi.fn();
  window.addEventListener(SYNCED_EVENT, synced);
  act(() => { hook.result.current!.saveTargets(request); });
  await waitFor(() => expect(hook.result.current!.targetSaving).toBe(false));
  window.removeEventListener(SYNCED_EVENT, synced);
  return { synced, hook };
}

describe("Settings saveTargets", () => {
  it("persists the saved revision and dispatches SYNCED_EVENT", async () => {
    const { synced, hook } = await save(response(rev("00000000-0000-4000-8000-000000000021", "2020-01-01", 2100)));
    expect(state.store.settings.activeTargetProfile?.training.kcal).toBe(2100);
    expect(synced).toHaveBeenCalledTimes(1);
    expect(hook.result.current!.settings.activeTargetProfile?.training.kcal).toBe(2100);
  });

  it("keeps a future-dated revision in the history, not as the current cache", async () => {
    const { synced } = await save(response(rev("00000000-0000-4000-8000-000000000022", "2999-01-01", 2500)));
    expect(state.store.settings.activeTargetProfile?.training.kcal).not.toBe(2500);
    expect(state.store.settings.targetHistory?.map((r) => r.id)).toContain("00000000-0000-4000-8000-000000000022");
    expect(synced).toHaveBeenCalledTimes(1);
  });

  it("writes nothing when the account changed while the POST was in flight", async () => {
    const before = { settings: defaultSettings() } as unknown as Store;
    state.store = before;
    acct.h = { id: "a" }; acct.current = false;
    posted.result = response(rev("00000000-0000-4000-8000-000000000023", "2020-01-01", 2100));
    const { useSettingsController } = await import("@/components/settings/use-settings-controller");
    const hook = renderHook(() => useSettingsController());
    await waitFor(() => expect(hook.result.current).not.toBeNull());
    const synced = vi.fn();
    window.addEventListener(SYNCED_EVENT, synced);
    act(() => { hook.result.current!.saveTargets(request); });
    await waitFor(() => expect(hook.result.current!.targetSaving).toBe(false));
    window.removeEventListener(SYNCED_EVENT, synced);
    expect(state.store).toBe(before);
    expect(synced).not.toHaveBeenCalled();
  });
});
