// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResolvedSlot } from "@/lib/types";

const api = vi.hoisted(() => ({
  favoriteMealFor: vi.fn(), saveFavoriteMeal: vi.fn(), removeFavoriteMeal: vi.fn(), undoSaveFavoriteMeal: vi.fn(),
}));
vi.mock("@/lib/favorite-meals-client", () => api);
vi.mock("@/lib/device/account", () => ({
  currentAccountOrNull: () => ({ userId: "u1", epoch: 1 }), AccountChanged: class AccountChanged extends Error {},
}));

import { useMealFavorites } from "./useMealFavorites";
import { AccountChanged } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { deferred } from "@/tests/helpers/coloc/components/today/_test-helpers";

const DATE = "2026-10-08", zero = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
const planned: ResolvedSlot = {
  slot: "meal-2", time: "12:30", label: "Meal 2", eaten: false, macros: zero,
  meal: { id: "suggested:abc", name: "Chicken and rice", slot: "meal-2", components: [], macros: zero, prepMinutes: 0, tags: [] },
  components: [{ name: "Chicken breast", qty: 5, unit: "oz", role: "protein", macros: zero }],
};
const empty: ResolvedSlot = { ...planned, slot: "meal-3", label: "Meal 3", meal: null, components: [] };
const syncNow = () => act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
const saveOk = (extra: object = {}) => ({ ok: true, id: "saved-9", newlyFavored: [], skipped: [], ...extra });
const setup = (eligible: Set<string> | null = new Set(["f1"])) => {
  const fb = { run: vi.fn(async (op: () => Promise<unknown>) => {
    try { return { ok: true as const, value: await op() }; } catch (error) { return { ok: false as const, error }; }
  }), notify: vi.fn(), phaseFor: vi.fn(() => undefined) };
  return { fb, ...renderHook(() => {
    const favorites = useMealFavorites({ eligible, feedback: fb });
    favorites.favoriteFor(planned, DATE); favorites.favoriteFor(empty, DATE);
    return { favoriteFor: (slot: ResolvedSlot) => favorites.favoriteFor(slot, DATE) };
  }) };
};
const lastNotice = (fb: ReturnType<typeof setup>["fb"]) => fb.notify.mock.calls.at(-1)?.[0];
const fav = (r: ReturnType<typeof setup>["result"]) => r.current.favoriteFor(planned);
beforeEach(() => { for (const fn of Object.values(api)) fn.mockReset(); });
afterEach(cleanup);

describe("useMealFavorites", () => {
  it("reads, skips empty, saves with verified set, names skipped foods, removes with re-save Undo, and shows error", async () => {
    api.favoriteMealFor.mockResolvedValue("saved-1"); const v1 = setup();
    await waitFor(() => expect(fav(v1.result)?.on).toBe(true));
    expect([api.favoriteMealFor.mock.calls[0][0], v1.result.current.favoriteFor(empty)])
      .toEqual([{ date: DATE, slotId: "meal-2", mealId: "suggested:abc" }, undefined]); v1.unmount();

    api.favoriteMealFor.mockResolvedValue(null);
    api.saveFavoriteMeal.mockResolvedValue(saveOk({ newlyFavored: ["chicken breast"] }));
    api.undoSaveFavoriteMeal.mockResolvedValue({ ok: true, id: "saved-9", cleared: ["chicken breast"], kept: [] });
    const eligible = new Set(["f1"]), v2 = setup(eligible);
    await waitFor(() => expect(fav(v2.result)?.on).toBe(false)); await act(async () => { fav(v2.result)?.onToggle(); });
    expect(api.saveFavoriteMeal).toHaveBeenCalledWith(
      { name: "Chicken and rice", components: planned.components, source: { date: DATE, slotId: "meal-2", mealId: "suggested:abc" } },
      { eligible });
    await waitFor(() => expect(fav(v2.result)?.on).toBe(true));
    expect(lastNotice(v2.fb).message).toBe("Chicken and rice saved to favorite meals.");
    await act(async () => { lastNotice(v2.fb).action.action(); });
    expect(api.undoSaveFavoriteMeal).toHaveBeenCalledWith("saved-9", ["chicken breast"]);
    await waitFor(() => expect(fav(v2.result)?.on).toBe(false)); v2.unmount();

    api.saveFavoriteMeal.mockResolvedValue(saveOk({ skipped: ["almond butter"] })); const v3 = setup();
    await waitFor(() => expect(fav(v3.result)).toBeDefined()); await act(async () => { fav(v3.result)?.onToggle(); });
    expect(lastNotice(v3.fb).message).toBe("Chicken and rice saved to favorite meals. Not favored yet: almond butter."); v3.unmount();

    api.favoriteMealFor.mockResolvedValue("saved-1"); api.removeFavoriteMeal.mockResolvedValue({ ok: true, id: "saved-1" });
    api.saveFavoriteMeal.mockClear(); api.saveFavoriteMeal.mockResolvedValue(saveOk({ id: "saved-2" })); const v4 = setup();
    await waitFor(() => expect(fav(v4.result)?.on).toBe(true)); await act(async () => { fav(v4.result)?.onToggle(); });
    expect(api.removeFavoriteMeal).toHaveBeenCalledWith("saved-1");
    await waitFor(() => expect(fav(v4.result)?.on).toBe(false));
    expect(lastNotice(v4.fb).message).toBe("Chicken and rice removed from favorite meals. Your Favored foods are unchanged.");
    await act(async () => { lastNotice(v4.fb).action.action(); }); expect(api.saveFavoriteMeal).toHaveBeenCalledTimes(1); v4.unmount();

    api.favoriteMealFor.mockResolvedValue(null);
    api.saveFavoriteMeal.mockResolvedValue({ ok: false, reason: "offline", message: "Saving a meal needs a connection." });
    const v5 = setup(); await waitFor(() => expect(fav(v5.result)).toBeDefined());
    await act(async () => { fav(v5.result)?.onToggle(); });
    expect([v5.fb.notify.mock.calls.at(-1)?.[0], fav(v5.result)?.on])
      .toEqual([{ tone: "error", message: "Saving a meal needs a connection." }, false]);
  });

  it.each([[null, false, "saved-3", true], ["saved-1", true, "saved-1", true]] as const)(
    "re-reads after sync without blinking (initial=%s)", async (initial, mid, next, end) => {
      const d = deferred<string>(); api.favoriteMealFor.mockResolvedValueOnce(initial).mockImplementation(() => d.promise);
      const { result } = setup(); await waitFor(() => expect(fav(result)?.on).toBe(mid));
      await syncNow(); await waitFor(() => expect(api.favoriteMealFor).toHaveBeenCalledTimes(2));
      expect(fav(result)?.on).toBe(mid); await act(async () => { d.resolve(next); });
      await waitFor(() => expect(fav(result)?.on).toBe(end));
    });

  it("handles AccountChanged quietly, deduplicates writes, and guards newer sync saves from late Undo", async () => {
    const unhandled = vi.fn(); process.on("unhandledRejection", unhandled);
    try {
      api.favoriteMealFor.mockResolvedValue(null); api.saveFavoriteMeal.mockRejectedValueOnce(new AccountChanged());
      const v1 = setup(); await waitFor(() => expect(fav(v1.result)).toBeDefined());
      await act(async () => { fav(v1.result)?.onToggle(); }); await new Promise((r) => setTimeout(r, 20));
      expect([v1.fb.notify.mock.calls.length, fav(v1.result)?.pending]).toEqual([0, false]); v1.unmount();

      api.saveFavoriteMeal.mockResolvedValue(saveOk()); api.undoSaveFavoriteMeal.mockRejectedValueOnce(new AccountChanged());
      const v2 = setup(); await waitFor(() => expect(fav(v2.result)).toBeDefined());
      await act(async () => { fav(v2.result)?.onToggle(); }); await act(async () => { lastNotice(v2.fb).action.action(); });
      await new Promise((r) => setTimeout(r, 20)); expect(unhandled).not.toHaveBeenCalled(); v2.unmount();
    } finally { process.off("unhandledRejection", unhandled); }

    const save = deferred<unknown>(); api.saveFavoriteMeal.mockClear(); api.saveFavoriteMeal.mockImplementationOnce(() => save.promise);
    const v3 = setup(); await waitFor(() => expect(fav(v3.result)).toBeDefined());
    const toggle = fav(v3.result)!.onToggle; act(() => { toggle(); toggle(); });
    expect(api.saveFavoriteMeal).toHaveBeenCalledTimes(1); await act(async () => { save.resolve(saveOk()); }); v3.unmount();

    for (const sameTick of [false, true]) {
      api.favoriteMealFor.mockReset(); api.favoriteMealFor.mockResolvedValue(null);
      api.saveFavoriteMeal.mockResolvedValueOnce(saveOk()); api.removeFavoriteMeal.mockResolvedValue({ ok: true, id: "saved-10" });
      const undone = deferred<unknown>(); api.undoSaveFavoriteMeal.mockImplementation(() => undone.promise);
      const { result, fb, unmount } = setup(); await waitFor(() => expect(fav(result)).toBeDefined());
      await act(async () => { fav(result)?.onToggle(); }); act(() => { lastNotice(fb).action.action(); });
      if (!sameTick) expect(fav(result)?.pending).toBe(true);
      api.favoriteMealFor.mockResolvedValue("saved-10");
      if (sameTick) {
        await act(async () => {
          window.dispatchEvent(new Event(SYNCED_EVENT)); undone.resolve(saveOk({ cleared: [], kept: [] }));
        });
      } else {
        await syncNow(); await waitFor(() => expect(fav(result)?.on).toBe(true));
        await act(async () => { undone.resolve(saveOk({ cleared: [], kept: [] })); });
      }
      await waitFor(() => expect(fav(result)?.on).toBe(true));
      await act(async () => { fav(result)?.onToggle(); });
      expect(api.removeFavoriteMeal).toHaveBeenCalledWith("saved-10"); unmount();
    }
  });

  it("retries failing reads with 1/2/4s backoff then waits for sync, and schedules nothing after unmount", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      api.favoriteMealFor.mockRejectedValueOnce(new Error("idb closed")).mockResolvedValue("saved-1");
      const v1 = setup(); await waitFor(() => expect(api.favoriteMealFor).toHaveBeenCalledTimes(1));
      await act(async () => {}); expect(fav(v1.result)).toBeUndefined();
      await act(async () => { vi.advanceTimersByTime(1100); }); await waitFor(() => expect(fav(v1.result)?.on).toBe(true)); v1.unmount();

      api.favoriteMealFor.mockReset(); api.favoriteMealFor.mockRejectedValue(new Error("idb closed"));
      const v2 = setup(); await waitFor(() => expect(api.favoriteMealFor).toHaveBeenCalledTimes(1));
      for (const [ms, calls] of [[1100, 2], [2100, 3], [4100, 4]] as const) {
        await act(async () => { vi.advanceTimersByTime(ms); });
        await waitFor(() => expect(api.favoriteMealFor).toHaveBeenCalledTimes(calls));
      }
      await act(async () => { vi.advanceTimersByTime(10_000); });
      expect([api.favoriteMealFor.mock.calls.length, fav(v2.result)]).toEqual([4, undefined]);
      api.favoriteMealFor.mockResolvedValue("saved-1"); await syncNow();
      await waitFor(() => expect(fav(v2.result)?.on).toBe(true)); v2.unmount();

      const d = deferred<unknown>(); api.favoriteMealFor.mockReset(); api.favoriteMealFor.mockImplementation(() => d.promise);
      const v3 = setup(); await waitFor(() => expect(api.favoriteMealFor).toHaveBeenCalledTimes(1)); v3.unmount();
      await act(async () => { d.reject(new Error("idb closed")); }); expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});
