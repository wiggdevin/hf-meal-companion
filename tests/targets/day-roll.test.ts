// @vitest-environment jsdom
// t24b (c): future-dated revision rolls into current cache after local midnight with no write/network.
import { describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { defaultSettings } from "@/lib/store";
import { msUntilNextLocalDay, refreshTargetDay, settingsForTargetDay as forDay, targetDayRoll } from "@/lib/targets/day-roll";
import { settingsWithTargetRevisions, targetRevisionFromProfile } from "@/lib/targets/revision";
import { startAccountSync } from "@/lib/sync/account-sync";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { Settings, Store } from "@/lib/types";
import { baseProfile } from "./_harness";

const rev = (id: string, effective_from: string, r: number, kcal: number) => targetRevisionFromProfile(baseProfile({
  id, effective_from, rev: r, kcal_train: kcal, kcal_rest: kcal - 200,
  training_macros: { kcal, protein: 120, carbs: 200, fat: 70 }, rest_macros: { kcal: kcal - 200, protein: 120, carbs: 150, fat: 70 },
}))!;
const OCT_5 = rev("00000000-0000-4000-8000-000000000005", "2026-10-05", 5, 1900);
const OCT_6 = rev("00000000-0000-4000-8000-000000000006", "2026-10-06", 6, 2100);
const pulled = (): Settings => settingsWithTargetRevisions(defaultSettings(), [OCT_5, OCT_6], "2026-10-05");
const H = { userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } as AccountHandle;

describe("target day roll", () => {
  it("rolls from history on its date and leaves unchanged/unsaved/empty caches alone", () => {
    const [before, empty] = [pulled(), defaultSettings()];
    const after = forDay(before, "2026-10-06");
    const cand = { ...before, activeTargetProfile: { ...OCT_6, revision: undefined } };
    expect([before.activeTargetProfile?.id, after.activeTargetProfile?.id, after.trainingKcal,
      forDay(before, "2026-10-05"), forDay(cand as unknown as Settings, "2026-10-06"), forDay(empty, "2026-10-06")])
      .toEqual([OCT_5.id, OCT_6.id, OCT_6.pins.trainingKcal, before, cand, empty]);
  });
  it("re-resolves once per local day, skips AccountChanged, and counts to local midnight", () => {
    let store = { settings: pulled() } as Store;
    const save = vi.fn((_h: AccountHandle, next: Store) => { store = next; });
    let now = new Date(2026, 9, 5, 23, 59, 0);
    const roll = targetDayRoll(H, { now: () => now, load: () => store, save });
    expect(roll()).toBe(false);
    now = new Date(2026, 9, 5, 23, 59, 50);
    expect(roll()).toBe(false);
    now = new Date(2026, 9, 6, 0, 0, 30);
    expect([roll(), store.settings.activeTargetProfile?.id, roll()]).toEqual([true, OCT_6.id, false]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(H, expect.anything(), { silent: true });
    expect([refreshTargetDay(H, "2026-10-06", { load: () => store, save: () => { throw new Error("AccountChanged"); } }),
      msUntilNextLocalDay(new Date(2026, 9, 5, 23, 59, 0)), msUntilNextLocalDay(new Date(2026, 9, 5, 23, 59, 59, 500))])
      .toEqual([false, 61_000, 1500]);
  });
  it("rolls on start, visibilitychange, and local midnight in account sync", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 9, 5, 23, 59, 0));
      const [roll, synced] = [vi.fn(() => true), vi.fn()];
      window.addEventListener(SYNCED_EVENT, synced);
      const stop = startAccountSync(H, { run: async () => {}, flushUndos: async () => {}, rollTargetDay: roll });
      expect(roll).toHaveBeenCalledTimes(1);
      document.dispatchEvent(new Event("visibilitychange"));
      expect(roll).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(61_000);
      expect([roll.mock.calls.length, synced.mock.calls.length]).toEqual([3, 3]);
      stop();
      vi.advanceTimersByTime(86_400_000);
      expect(roll).toHaveBeenCalledTimes(3);
      window.removeEventListener(SYNCED_EVENT, synced);
    } finally { vi.useRealTimers(); }
  });
});
