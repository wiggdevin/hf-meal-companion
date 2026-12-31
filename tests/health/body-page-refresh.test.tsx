// @vitest-environment jsdom
/** useBodyDashboard refreshes days after SYNCED_EVENT (serialized) and persists approved proposal revisions. */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultSettings } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { Store, TargetRevision } from "@/lib/types";
import { TEST_USER } from "@/tests/helpers/account";
import { setupDomTest, teardownDomTest, withSyncedEvent } from "./_body_harness";

const mocks = vi.hoisted(() => ({
  daily: vi.fn(), fetchTargets: vi.fn(), store: null as unknown as Store, saved: [] as Store[],
}));
vi.mock("@/lib/health-client", () => ({ fetchDaily: mocks.daily }));
vi.mock("@/lib/estimator-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/estimator-client")>(),
  fetchExpenditure: vi.fn(async () => null), fetchProposals: vi.fn(async () => null), fetchTargets: mocks.fetchTargets,
}));
vi.mock("@/lib/body-profile-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/body-profile-client")>(),
  useBodyProfile: () => ({ status: "loading" }),
}));
vi.mock("@/lib/store", async (original) => ({
  ...await original<typeof import("@/lib/store")>(),
  loadStore: () => mocks.store,
  saveStore: (next: Store) => { mocks.store = next; mocks.saved.push(next); },
}));

const { useBodyDashboard } = await import("@/lib/health/body-page");
const day = (date: string, weightKg: number) => ({ response: { days: [{ date, weightKg }] } });
const revision: TargetRevision = {
  id: "00000000-0000-4000-8000-000000000020", revision: 2, source: "derived", effectiveFrom: "2020-01-01",
  training: { kcal: 2100, protein: 120, carbs: 228, fat: 80 }, rest: { kcal: 1800, protein: 120, carbs: 153, fat: 80 },
  pins: { trainingKcal: null, restKcal: null, proteinG: null },
  inputs: {
    effectiveDate: "2020-01-01", weightKg: 60, weightSource: "weigh-in", trainingWeekdays: [1, 3, 4, 5],
    activity: "moderate", goal: "recomp", formulaName: "profile-energy-v1",
  },
} as TargetRevision;

beforeEach(() => {
  setupDomTest(TEST_USER);
  mocks.store = { settings: defaultSettings(), days: {} } as unknown as Store;
  mocks.saved = [];
  mocks.daily.mockReset().mockResolvedValue({ response: { days: [] } });
  mocks.fetchTargets.mockReset();
});
afterEach(teardownDomTest);

describe("the body page's days", () => {
  it("are read again when the day turns", async () => {
    const { rerender } = renderHook(({ today }) => useBodyDashboard(today), { initialProps: { today: "2026-10-06" } });
    await act(async () => {}); rerender({ today: "2026-10-06" }); await act(async () => {});
    expect(mocks.daily).toHaveBeenCalledTimes(1);
    rerender({ today: "2026-10-07" }); await act(async () => {});
    expect(mocks.daily).toHaveBeenCalledTimes(2);
  });
  it("follow a sync pass", async () => {
    mocks.daily.mockResolvedValueOnce(day("2026-10-06", 80)).mockResolvedValueOnce(day("2026-10-07", 79.6));
    const { result } = renderHook(() => useBodyDashboard());
    await act(async () => {});
    expect(result.current.daily).toEqual(day("2026-10-06", 80));
    await act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
    expect(mocks.daily).toHaveBeenCalledTimes(2);
    expect(result.current.daily).toEqual(day("2026-10-07", 79.6));
  });

  it("read one at a time: a burst of passes costs one more read, landing after the slow one", async () => {
    let slow!: (value: unknown) => void;
    mocks.daily.mockImplementationOnce(() => new Promise((resolve) => { slow = resolve; }))
      .mockResolvedValueOnce(day("2026-10-07", 79.6));
    const { result } = renderHook(() => useBodyDashboard());
    await act(async () => { for (let i = 0; i < 5; i += 1) window.dispatchEvent(new Event(SYNCED_EVENT)); });
    expect(mocks.daily).toHaveBeenCalledTimes(1);
    await act(async () => { slow(day("2026-10-06", 80)); });
    await act(async () => {});
    expect(mocks.daily).toHaveBeenCalledTimes(2);
    expect(result.current.daily).toEqual(day("2026-10-07", 79.6));
  });
});

describe("body page proposal approval", () => {
  const decideWith = async (target: unknown, decisions: ("approve" | "reject")[]) => {
    mocks.fetchTargets.mockResolvedValue(target);
    const { result } = renderHook(() => useBodyDashboard());
    await act(async () => {});
    return (await withSyncedEvent(async () => {
      for (const d of decisions) await act(async () => { await result.current.onProposalDecided(d); });
    })).synced;
  };
  it("persists the approved revision and dispatches SYNCED_EVENT", async () => {
    const synced = await decideWith({
      id: "t1", mode: "grams", raisedToFloor: false, resolved: { training: revision.training, rest: revision.rest }, revision,
    }, ["approve"]);
    expect(mocks.saved).toHaveLength(1);
    expect(mocks.saved[0].settings.activeTargetProfile?.training.kcal).toBe(2100);
    expect(mocks.saved[0].settings.targetHistory?.map((r) => r.id)).toContain(revision.id);
    expect(synced).toHaveBeenCalledTimes(1);
  });
  it("writes nothing on a rejection or a needs_profile answer", async () => {
    const synced = await decideWith(null, ["reject", "approve"]);
    expect(mocks.saved).toHaveLength(0);
    expect(synced).not.toHaveBeenCalled();
  });
});
