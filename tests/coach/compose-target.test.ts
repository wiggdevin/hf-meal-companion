import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const dayContext = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/lib/server/day-context", () => ({ buildDayContext: vi.fn(async () => dayContext.value) }));

const zero = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
const remaining = { kcal: 1800, protein: 150, carbs: 180, fat: 60 };
const slot = (id: string, state: "empty" | "pending" | "eaten", totals = zero) =>
  ({ slot: id, label: id, title: id, time: "08:00", state, totals });
const admin = {} as SupabaseClient;
const clock = { tz: "UTC", date: "2026-09-21" };
afterEach(() => { dayContext.value = null; });

describe("composeTarget", () => {
  it("throws when remaining is null, shares empty days, and uses slot totals or pending share", async () => {
    const { composeTarget } = await import("@/lib/server/coach-ports");
    dayContext.value = { remaining: null, slots: [slot("meal-1", "empty")] };
    await expect(composeTarget(admin, "u1", "meal-1", clock)).rejects.toThrow("Profile setup is required before sizing a meal.");

    dayContext.value = { remaining, slots: ["meal-1", "meal-2", "meal-3", "coffee"].map((id) => slot(id, "empty")) };
    expect(await composeTarget(admin, "u1", "meal-1", clock)).toEqual({ kcal: 600, protein: 50, carbs: 60, fat: 20 });

    const lunch = { kcal: 700, protein: 50, carbs: 70, fat: 25 };
    dayContext.value = { remaining, slots: [slot("meal-1", "eaten", lunch), slot("meal-2", "pending", lunch),
      slot("meal-3", "pending", lunch)] };
    expect(await composeTarget(admin, "u1", "meal-2", clock)).toEqual(lunch);
    expect(await composeTarget(admin, "u1", undefined, clock)).toEqual({ kcal: 900, protein: 75, carbs: 90, fat: 30 });
  });

  it.each([
    [undefined, { kcal: 450, protein: 38, carbs: 45, fat: 15 },
      [{ kcal: 600, protein: 50, carbs: 60, fat: 20 }, { kcal: 600, protein: 50, carbs: 60, fat: 20 },
        { kcal: 600, protein: 50, carbs: 60, fat: 20 }]],
    [{ kcal: 1600 / 3, protein: 115 / 3, carbs: 140 / 3, fat: 58 / 3 },
      { kcal: 1600 / 3, protein: 115 / 3, carbs: 140 / 3, fat: 58 / 3 },
      [{ kcal: 200, protein: 5, carbs: 40, fat: 2 }, { kcal: 800, protein: 58, carbs: 70, fat: 29 },
        { kcal: 800, protein: 58, carbs: 70, fat: 29 }]],
  ])("sizes a cleared named slot from its account share", async (planningTarget, expected, meals) => {
    dayContext.value = { remaining, ...(planningTarget ? { planningTarget } : {}),
      slots: [slot("meal-1", "pending", meals[0]), slot("meal-2", "pending", meals[1]),
        slot("meal-3", "pending", meals[2]), slot("meal-4", "empty")] };
    const { composeTarget, suggestionTarget } = await import("@/lib/server/coach-ports");
    expect(await composeTarget(admin, "u1", "meal-4", clock)).toEqual(expected);
    expect(await suggestionTarget(admin, "u1", { kind: "meal", count: 3, slot: "meal-4", fitRemaining: true }, clock)).toEqual(expected);
  });
});
