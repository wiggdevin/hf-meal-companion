// @vitest-environment jsdom
/** Phase 19 R2 / §7: useRebalancePanel fails closed, re-reads store without cache, and matches Today's resolveDay inputs. */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { clearMeal } from "@/lib/today/meal-actions";
import { loadStore, saveStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { useRebalancePanel } from "@/lib/rebalance/panel-client";
import { resolveDay } from "@/lib/resolve";
import { starterChoices, starterDefaultIds, starterFood } from "@/lib/foods/starter";
import { todayResolveInputs, type TodayLive } from "@/lib/today/resolve-inputs";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { ResolvedDay, Store } from "@/lib/types";

const reads = vi.hoisted(() => ({ access: vi.fn() }));
vi.mock("@/lib/device/account", async (orig) => ({ ...(await orig<typeof import("@/lib/device/account")>()), accountFetch: reads.access }));
const captured = vi.hoisted(() => ({ days: [] as unknown[] }));
vi.mock("@/lib/resolve", async (orig) => {
  const actual = await orig<typeof import("@/lib/resolve")>();
  return { ...actual, resolveDay: (...args: Parameters<typeof actual.resolveDay>) => {
    const day = actual.resolveDay(...args); captured.days.push(day); return day;
  } };
});

const DATE = "2026-10-06";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const slotKcal = (day: ResolvedDay, slot: string) => day.slots.find((e) => e.slot === slot)?.macros.kcal ?? 0;
const nut = (value: number) => ({ value, status: "known" as const, sourceRevisionId: 1 });
const profile = (p = 140, c = 180, f = 72) => ({ revision: 1, training: { kcal: 2000, protein: p, carbs: c, fat: f },
  rest: { kcal: 2000, protein: p, carbs: c, fat: f }, pins: { trainingKcal: null, restKcal: null, proteinG: null } });
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

function starterAccount(ruleReviewReady: boolean): { store: Store; foods: Record<string, unknown> } {
  const rules = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null };
  const foods = Object.fromEntries(starterDefaultIds(starterChoices([], rules)).map((id) => {
    const food = starterFood(id, "eats"); return [food.id, food];
  }));
  const store = loadStore();
  store.foods = foods as Store["foods"];
  store.settings = { ...store.settings, onboardedAt: "2026-09-26T12:00:00Z", trainingWeekdays: [],
    mealsPerDay: 3, ruleReviewReady, activeTargetProfile: profile() } as Store["settings"];
  delete store.days[DATE];
  return { store, foods };
}
const acceptedRow = (): AcceptedRecipeSelection => ({
  id: "sel-1", localDate: DATE, slotId: "meal-2", recipeId: "r-1", recipeRevisionId: "rr-1", recipeName: "Test stew",
  servingFraction: 1, ingredientSnapshot: [], exactFitAvailable: true, approximateFitAvailable: true, evidenceIssues: [], planRevision: 1,
  nutritionSnapshot: { kcal: nut(777), protein: nut(41), carbs: nut(80), fat: nut(22) },
});

beforeEach(() => {
  bindAccount("11111111-1111-4111-8111-111111111111");
  reads.access.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${DATE}T12:00:00`)); // local noon keeps "today" stable across zones
});
afterEach(() => { cleanup(); vi.useRealTimers(); unbindAccount(); });

describe("fail-closed gate and re-read", () => {
  it.each([
    ["401", () => json({ error: "unauthorized" }, 401)], ["404", () => json({}, 404)], ["500", () => json({}, 500)],
    ["malformed", () => new Response("not json")], ["missing", () => json({})],
    ["false", () => json({ enabled: false })], ["non-boolean", () => json({ enabled: "yes" })],
  ])("stays hidden on %s", async (_l, respond) => {
    reads.access.mockResolvedValue(respond());
    const { result } = renderHook(() => useRebalancePanel(DATE));
    await flush();
    expect(result.current).toEqual({ show: false });
  });

  it("shows only on enabled: true, stays hidden on timeout/dev fallback, and reflects clearMeal + SYNCED_EVENT", async () => {
    reads.access.mockRejectedValueOnce(new Error("No answer within 6000 ms."));
    const t = renderHook(() => useRebalancePanel(DATE)); await flush();
    expect(t.result.current).toEqual({ show: false }); cleanup();
    vi.stubEnv("NODE_ENV", "development");
    try {
      reads.access.mockResolvedValueOnce(json({}, 404));
      const d = renderHook(() => useRebalancePanel(DATE)); await flush();
      expect(d.result.current).toEqual({ show: false }); cleanup();
    } finally { vi.unstubAllEnvs(); }

    reads.access.mockImplementation(async () => json({ enabled: true }));
    const store = loadStore();
    store.settings = { ...store.settings, trainingWeekdays: [], mealsPerDay: 3, ruleReviewReady: true,
      activeTargetProfile: profile(100, 200, 70) } as typeof store.settings;
    const meal = (title: string, kcal: number, protein: number, carbs: number, fat: number) => ({
      baseMealId: null, title, components: [{ name: title, qty: 1, unit: "whole" as const, role: "free" as const, macros: { kcal, protein, carbs, fat } }],
    });
    store.days[DATE] = { date: DATE, itemOverrides: { "meal-1": meal("Oats", 500, 25, 62, 11), "meal-2": meal("Lunch", 600, 30, 75, 13) } };
    saveStore(store);
    const { result, rerender } = renderHook(() => useRebalancePanel(DATE));
    expect(result.current).toEqual({ show: false });
    await waitFor(() => expect(result.current.show).toBe(true));
    expect(result.current.show && result.current.cards.some((c) => c.slot === "meal-2")).toBe(true);
    const before = loadStore();
    saveStore({ ...before, days: { ...before.days, [DATE]: { ...before.days[DATE],
      itemOverrides: { ...before.days[DATE].itemOverrides, "meal-2": clearMeal(before.days[DATE].itemOverrides?.["meal-2"], null) } } } });
    rerender();
    expect(result.current.show && result.current.cards.some((c) => c.slot === "meal-2")).toBe(false);
    cleanup();

    const sa = starterAccount(true); saveStore(sa.store);
    const empty = renderHook(() => useRebalancePanel(DATE));
    await waitFor(() => expect(empty.result.current.show).toBe(true));
    expect(empty.result.current.show && empty.result.current.cards.length > 0 && empty.result.current.cards.every((c) => c.kcal === 0)).toBe(true);
    const withIds = renderHook(() => useRebalancePanel(DATE, { eligibleFoodIds: new Set(Object.keys(sa.foods)),
      accepted: null, recipeAccessEnabled: false, ruleReviewReady: true }));
    await waitFor(() => expect(withIds.result.current.show).toBe(true));
    expect(withIds.result.current.show && withIds.result.current.cards.some((c) => c.kcal > 0)).toBe(true);
    act(() => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
    expect(withIds.result.current.show).toBe(true);
  });
});

describe("Today and the panel resolve the same day", () => {
  type Eligible = "absent" | "empty" | "populated";
  type Accepted = "disabled" | "current-date" | "stale-date";
  const live = (foods: Record<string, unknown>, e: Eligible, a: Accepted, ready: boolean): TodayLive => ({
    eligibleFoodIds: e === "absent" ? undefined : e === "empty" ? new Set<string>() : new Set(Object.keys(foods)),
    accepted: { date: a === "stale-date" ? "2026-10-05" : DATE, rows: [acceptedRow()] },
    recipeAccessEnabled: a !== "disabled", ruleReviewReady: ready,
  });
  const matrix: [Eligible, Accepted, boolean][] = (["absent", "empty", "populated"] as const).flatMap((e) =>
    (["disabled", "current-date", "stale-date"] as const).flatMap((a) => [true, false].map((r): [Eligible, Accepted, boolean] => [e, a, r])));

  it.each(matrix)("eligible %s, accepted %s, live ready %s (stored opposite)", async (e, a, ready) => {
    reads.access.mockImplementation(async () => json({ enabled: true }));
    const { store, foods } = starterAccount(!ready); saveStore(store);
    const inputs = live(foods, e, a, ready);
    const today = resolveDay(...todayResolveInputs(loadStore(), DATE, inputs).args);
    captured.days.length = 0;
    renderHook(() => useRebalancePanel(DATE, inputs));
    await waitFor(() => expect(captured.days.length).toBeGreaterThan(0));
    expect(captured.days.at(-1)).toEqual(today);
  });

  it("is not vacuous: readiness and accepted recipe change resolved kcal", () => {
    const { store, foods } = starterAccount(false);
    const day = (inputs: TodayLive) => resolveDay(...todayResolveInputs(store, DATE, inputs).args);
    const ready = day(live(foods, "populated", "disabled", true));
    expect(slotKcal(ready, "meal-1")).toBeGreaterThan(0);
    expect(slotKcal(day(live(foods, "populated", "disabled", false)), "meal-1")).not.toBe(slotKcal(ready, "meal-1"));
    expect(slotKcal(day(live(foods, "populated", "current-date", true)), "meal-2")).toBe(777);
    expect(slotKcal(ready, "meal-2")).not.toBe(777);
    expect(slotKcal(day(live(foods, "populated", "stale-date", true)), "meal-2")).not.toBe(777);
  });
});
