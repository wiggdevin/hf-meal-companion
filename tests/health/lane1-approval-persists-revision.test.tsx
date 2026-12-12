// @vitest-environment jsdom
/** Approving a proposal on /body persists the approved revision and tells Today and Week. */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { defaultSettings } from "@/lib/store";
import type { Store, TargetRevision } from "@/lib/types";
import { TEST_USER } from "@/tests/helpers/account";

const state = vi.hoisted(() => ({
  fetchTargets: vi.fn(), store: null as unknown as Store, saved: [] as Store[],
}));
vi.mock("@/lib/health-client", () => ({ fetchDaily: async () => ({ response: { days: [] } }) }));
vi.mock("@/lib/estimator-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/estimator-client")>(),
  fetchExpenditure: vi.fn(async () => null), fetchProposals: vi.fn(async () => null),
  fetchTargets: state.fetchTargets,
}));
vi.mock("@/lib/body-profile-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/body-profile-client")>(),
  useBodyProfile: () => ({ status: "loading" }),
}));
vi.mock("@/lib/store", async (original) => ({
  ...await original<typeof import("@/lib/store")>(),
  loadStore: () => state.store,
  saveStore: (next: Store) => { state.store = next; state.saved.push(next); },
}));

const { useBodyDashboard } = await import("@/lib/health/body-page");

const revision: TargetRevision = {
  id: "00000000-0000-4000-8000-000000000020", revision: 2, source: "derived",
  effectiveFrom: "2020-01-01",
  training: { kcal: 2100, protein: 120, carbs: 228, fat: 80 },
  rest: { kcal: 1800, protein: 120, carbs: 153, fat: 80 },
  pins: { trainingKcal: null, restKcal: null, proteinG: null },
  inputs: { effectiveDate: "2020-01-01", weightKg: 60, weightSource: "weigh-in",
    trainingWeekdays: [1, 3, 4, 5], activity: "moderate", goal: "recomp",
    formulaName: "profile-energy-v1" },
} as TargetRevision;

beforeEach(() => {
  unbindAccount(); bindAccount(TEST_USER);
  state.store = { settings: defaultSettings() } as unknown as Store; state.saved = [];
  state.fetchTargets.mockReset();
});
afterEach(() => { cleanup(); unbindAccount(); });

describe("body page proposal approval", () => {
  it("persists the approved revision and dispatches SYNCED_EVENT", async () => {
    state.fetchTargets.mockResolvedValue({ id: "t1", mode: "grams", raisedToFloor: false,
      resolved: { training: revision.training, rest: revision.rest }, revision });
    const { result } = renderHook(() => useBodyDashboard());
    await act(async () => {});
    const synced = vi.fn();
    window.addEventListener(SYNCED_EVENT, synced);
    await act(async () => { await result.current.onProposalDecided("approve"); });
    window.removeEventListener(SYNCED_EVENT, synced);
    expect(state.saved).toHaveLength(1);
    expect(state.saved[0].settings.activeTargetProfile?.training.kcal).toBe(2100);
    expect(state.saved[0].settings.targetHistory?.map((r) => r.id)).toContain(revision.id);
    expect(synced).toHaveBeenCalledTimes(1);
  });

  it("writes nothing on a rejection or a needs_profile answer", async () => {
    state.fetchTargets.mockResolvedValue(null);
    const { result } = renderHook(() => useBodyDashboard());
    await act(async () => {});
    const synced = vi.fn();
    window.addEventListener(SYNCED_EVENT, synced);
    await act(async () => { await result.current.onProposalDecided("reject"); });
    await act(async () => { await result.current.onProposalDecided("approve"); });
    window.removeEventListener(SYNCED_EVENT, synced);
    expect(state.saved).toHaveLength(0);
    expect(synced).not.toHaveBeenCalled();
  });
});
