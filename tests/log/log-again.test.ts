/** W123 (T5): Log again, recent meals, "You logged this before", swap rows, and viewedLogAt. */
import { describe, expect, it } from "vitest";
import { localDateFor } from "@/lib/log/contract";
import { logAgainRequest } from "@/lib/log/log-again";
import { canLogAgain, loggedBefore, recentMeals } from "@/lib/log/recent-meals";
import { viewedLogAt } from "@/lib/log/viewed-at";
import { recentSwapAlternatives } from "@/lib/today/swap-alternatives";
import type { Food } from "@/lib/foods";
import type { FoodPrefRefCache } from "@/lib/foods/prefs-client";
import type { StoredDay } from "@/lib/types";
import { EGG, RICE, entry, item } from "./fast/relog-fixtures";

const MEAL = entry("11111111-0000-4000-8000-000000000001", "2026-10-10T18:00:00.000Z",
  [{ ...item(EGG, 150), name: "Chicken breast" }, { ...item(RICE, 150), name: "Rice" }],
  { foodId: "meal", name: "Chicken & rice", slot: "meal-2", portionLabel: "2 items", grams: 300,
    macros: { kcal: 500, protein: 40, carbs: 50, fat: 10 } });

describe("Log again, recent meals, swap row & viewedLogAt", () => {
  it("rebuilds with new ids/clock, rejects unrebuildable entries, dedupes recent meals, checks swaps", () => {
    const at = new Date("2026-10-17T12:30:00.000Z"), { req, card } = logAgainRequest(MEAL, at, "UTC")!;
    const older = entry("11111111-0000-4000-8000-000000000002", "2026-10-08T18:00:00.000Z", [item(RICE, 100), item(EGG, 200)]);
    const days: Record<string, StoredDay> = {
      "2026-10-08": { extras: [older] } as StoredDay, "2026-10-10": { extras: [MEAL] } as StoredDay,
    };
    const foods: Record<string, Food> = {
      chicken: { id: "chicken", name: "Chicken breast", role: "protein", unit: "g",
        perUnit: { protein: 0.31, carbs: 0, fat: 0.036 }, status: "eats", updatedAt: "2026-10-01" },
      rice: { id: "rice", name: "Rice", role: "carb", unit: "g",
        perUnit: { protein: 0.027, carbs: 0.28, fat: 0.003 }, status: "eats", updatedAt: "2026-10-01" },
    };
    const refs = { chicken: { userRefId: EGG }, rice: { userRefId: RICE } } as unknown as FoodPrefRefCache;
    const recent = [{ id: MEAL.id, name: MEAL.name, items: MEAL.items! as unknown as Record<string, unknown>[] }];
    const target = { kcal: 450, protein: 40, carbs: 45, fat: 8 }, { rice: _r, ...noRice } = foods;
    const swaps = recentSwapAlternatives({ target, foods, refs, recent });
    expect([
      req.entry_id !== MEAL.id, card.id, req.eaten_at, req.local_date, req.base_rev,
      req.items.map((i) => [i.food_ref_id, i.grams]), req.items.some((i) => i.id === MEAL.items![0].id), card.rev, card.flags,
      canLogAgain({ ...MEAL, rev: undefined }), canLogAgain({ ...MEAL, localOnly: true }),
      canLogAgain({ ...MEAL, items: [item("local:egg", 50)] }),
      canLogAgain({ ...MEAL, items: [{ ...item(EGG, 1), grams: null }] }),
      logAgainRequest({ ...MEAL, rev: undefined }, new Date(), "UTC"),
      recentMeals(days).map((r) => r.entry.id), recentMeals(days, { before: "2026-10-10" }).map((r) => r.entry.id),
      loggedBefore(days, [RICE, EGG])?.date, loggedBefore(days, [RICE, null]), loggedBefore(days, [RICE]),
      swaps.map((r) => r.id), swaps[0].source, Math.abs(swaps[0].macros.kcal - target.kcal) <= target.kcal * 0.1,
      recentSwapAlternatives({ target, foods: noRice, refs, recent }),
      recentSwapAlternatives({ target, foods: { ...foods, rice: { ...foods.rice, status: "avoid" } }, refs, recent }),
    ]).toEqual([
      true, req.entry_id, at.toISOString(), "2026-10-17", undefined,
      [[EGG, 150], [RICE, 150]], false, undefined, undefined,
      false, false, false, false, null,
      [MEAL.id], [older.id], "2026-10-10", null, null,
      [`logged:${MEAL.id}`], "Recent meal", true, [], [],
    ]);
  });

  it("computes viewedLogAt for today/future/unknown/past days and unreadable slot times", () => {
    const at = viewedLogAt("2026-10-05", "2026-10-07", "08:30")!;
    expect([
      viewedLogAt("2026-10-07", "2026-10-07", "08:30"), viewedLogAt("2026-10-09", "2026-10-07", "08:30"),
      viewedLogAt("", "2026-10-07", "08:30"), at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes(),
      localDateFor(at.toISOString(), Intl.DateTimeFormat().resolvedOptions().timeZone),
      viewedLogAt("2026-10-05", "2026-10-07")!.getHours(), viewedLogAt("2026-10-05", "2026-10-07", "late")!.getHours(),
    ]).toEqual([undefined, undefined, undefined, 2026, 9, 5, 8, 30, "2026-10-05", 12, 12]);
  });
});
