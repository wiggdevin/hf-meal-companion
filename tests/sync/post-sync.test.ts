// T8: syncThenCatchUp runs independent post-sync catch-ups only after syncOnce succeeds.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Food } from "@/lib/foods";
import { resetTestAccount } from "@/tests/helpers/account";
import type { AccountHandle } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";

const m = vi.hoisted(() => ({
  backfill: vi.fn(), drain: vi.fn(), syncOnce: vi.fn(), retryPendingReconciles: vi.fn(),
  drainDeferredPicks: vi.fn(), drainWorldOpen: vi.fn(), drainTraining: vi.fn(), trainingPlan: vi.fn(), sendTicks: vi.fn(),
}));
vi.mock("@/lib/foods/prefs-client", () => ({ backfillFoodPrefs: (_h: unknown, f: unknown) => m.backfill(f) }));
vi.mock("@/lib/health/weigh-in-client", () => ({ drainWeighIns: () => m.drain() }));
vi.mock("@/lib/sync/client", () => ({ syncOnce: () => m.syncOnce() }));
vi.mock("@/lib/log/reconcile", () => ({ retryPendingReconciles: () => m.retryPendingReconciles() }));
vi.mock("@/lib/log/picked-deferred", () => ({ drainDeferredPicks: () => m.drainDeferredPicks() }));
vi.mock("@/lib/foods/world-open-client", () => ({ drainWorldOpenPending: () => m.drainWorldOpen() }));
vi.mock("@/lib/training/sessions-client", () => ({ drainTrainingSessions: () => m.drainTraining() }));
vi.mock("@/lib/shopping/offline/ticks", () => ({ sendTicks: (h: unknown) => m.sendTicks(h) }));
vi.mock("@/lib/training/plan-sync", () => ({ syncTrainingPlan: () => m.trainingPlan() }));

const { catchUpAfterSync, syncThenCatchUp } = await import("@/lib/sync/post-sync");
const FOODS = { rice: { id: "rice" } as unknown as Food };
let h: AccountHandle;

beforeEach(async () => {
  h = await resetTestAccount();
  m.backfill.mockReset().mockResolvedValue({ synced: 0, skipped: 0 });
  m.drain.mockReset().mockResolvedValue({ posted: 0, pending: 0 });
  m.syncOnce.mockReset().mockResolvedValue(undefined);
  m.retryPendingReconciles.mockReset().mockResolvedValue(undefined);
  m.drainDeferredPicks.mockReset().mockResolvedValue({ committed: [], waiting: [] });
  m.drainWorldOpen.mockReset().mockResolvedValue("none");
  for (const fn of [m.drainTraining, m.trainingPlan]) fn.mockReset().mockResolvedValue(undefined);
});

describe("syncThenCatchUp & catchUpAfterSync (T8)", () => {
  it("runs all catch-ups in order after sync succeeds, and skips all when sync fails", async () => {
    const order: string[] = []; m.syncOnce.mockImplementationOnce(async () => { order.push("sync"); });
    await syncThenCatchUp(h, () => { order.push("foods"); return FOODS; });
    expect(order).toEqual(["sync", "foods"]);
    expect(m.backfill).toHaveBeenCalledWith(FOODS);
    for (const fn of [m.syncOnce, m.drain, m.drainDeferredPicks, m.drainWorldOpen, m.drainTraining, m.trainingPlan]) expect(fn).toHaveBeenCalledTimes(1);
    for (const fn of [m.drain, m.backfill, m.drainDeferredPicks, m.drainWorldOpen, m.trainingPlan]) fn.mockClear();
    m.syncOnce.mockRejectedValueOnce(new Error("offline"));
    await expect(syncThenCatchUp(h, () => FOODS)).rejects.toThrow("offline");
    for (const fn of [m.drain, m.backfill, m.drainDeferredPicks, m.drainWorldOpen, m.trainingPlan]) expect(fn).not.toHaveBeenCalled();
  });
  it("sends the ticks of the shopping list that wait on this phone, and loads nothing for it when there are none", async () => {
    m.sendTicks.mockReset().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    await catchUpAfterSync(h, FOODS); expect(m.sendTicks).not.toHaveBeenCalled();
    const kept = new Map<string, string>(); // This file runs without a browser, so without its storage.
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } });
    writeAccountItem(h, "shopping-ticks", "[{}]"); await expect(catchUpAfterSync(h, FOODS)).resolves.toBeUndefined();
    await catchUpAfterSync(h, FOODS); expect(m.sendTicks.mock.calls).toEqual([[h], [h]]); vi.unstubAllGlobals();
    const source = readFileSync("lib/sync/post-sync.ts", "utf8"); expect(source).not.toMatch(/from\s+"@\/lib\/shopping\/offline\/ticks"/);
  });
  it("does not block or reject when individual catch-ups hang or fail, and lazy-loads training sessions", async () => {
    m.backfill.mockReturnValueOnce(new Promise(() => {}));
    await Promise.race([catchUpAfterSync(h, FOODS), new Promise((r) => setTimeout(r, 0))]);
    expect(m.drain).toHaveBeenCalledTimes(1);
    for (const [fn, check] of [[m.backfill, true], [m.drain, false], [m.drainTraining, true], [m.trainingPlan, true]] as const) {
      m.drain.mockClear(); fn.mockRejectedValueOnce(new Error("offline"));
      await expect(catchUpAfterSync(h, FOODS)).resolves.toBeUndefined();
      if (check) expect(m.drain).toHaveBeenCalledTimes(1);
    }
    const source = readFileSync("lib/sync/post-sync.ts", "utf8");
    for (const lazy of ["sessions-client", "plan-sync"]) expect(source).toContain(`import("@/lib/training/${lazy}")`);
    expect(source).not.toMatch(/from\s+"@\/lib\/training\//);
  });
});
