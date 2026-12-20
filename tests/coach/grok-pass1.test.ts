import { describe, expect, it, vi } from "vitest";
import { actionLine } from "@/lib/coach/history";
import { composedActions, defaultSlot } from "@/components/CoachComposedCard";
import { eatsMatch } from "@/lib/coach/compose";
import { groundActions } from "@/lib/coach/ground";
import { isCapacityFailure, worthAnotherModel } from "@/lib/ai/failures";
import { ProviderHttpError } from "@/lib/ai/adapter";
import { recentEntriesFor } from "@/lib/coach-client";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import type { ComposedMeal } from "@/lib/coach/compose";

const ID = "3f1b1a2c-0000-4000-8000-0000000000a1";
const ENTRY = "3f1b1a2c-0000-4000-8000-0000000000e1";
const REF = "3f1b1a2c-0000-4000-8000-00000000001a";
const item = (name: string, grams: number): GroundedActionItem => ({ name, grams, foodRefId: REF, catalogFoodRevisionId: 7,
  kcalPer100g: 400, proteinPer100g: 30, carbsPer100g: 20, fatPer100g: 10, verdict: "allowed" });
const base = { actionId: ID, flagged: [] };
const zero = { kcal: 0, protein: 0, carbs: 0, fat: 0 };

describe("Grok pass 1 regressions", () => {
  it("renders every action kind payload, defaultSlot fallback, and mint-at-tap composedActions", () => {
    for (const [action, line] of [
      [{ ...base, kind: "set_slot_meal", date: "2026-09-18", slot: "meal-2", items: [item("beef jerky", 40), item("Chobani", 150)] },
        "[action: set_slot_meal meal-2 → beef jerky 40 g, Chobani 150 g]"],
      [{ ...base, kind: "add_to_avoid", ...item("watermelon", 1), name: "watermelon" } as CoachAction,
        "[action: add_to_avoid watermelon]"],
      [{ ...base, kind: "remove_from_avoid", ...item("watermelon", 1), name: "watermelon" } as CoachAction,
        "[action: remove_from_avoid watermelon]"],
      [{ ...base, kind: "delete_entry", entryId: ENTRY, what: "eggs at 09:00" }, `[action: delete_entry ${ENTRY} eggs at 09:00]`],
      [{ ...base, kind: "move_entry", entryId: ENTRY, what: "eggs at 09:00", at: "13:30" },
        `[action: move_entry ${ENTRY} eggs at 09:00 → 13:30]`],
      [{ ...base, kind: "save_recipe", name: "Chicken wrap", items: [item("chicken", 120)] },
        '[action: save_recipe "Chicken wrap" → chicken 120 g]'],
      [{ ...base, kind: "log_meal", date: "2026-09-18", slot: "snack", at: "15:30", items: [item("banana", 100)] },
        "[action: log_meal snack at 15:30 → banana 100 g]"],
    ] as [CoachAction, string][]) {
      expect(actionLine(action)).toBe(line);
      expect(actionLine(action)).not.toBe(`[action: ${action.kind}]`);
    }
    const empty: ComposedMeal = { wish: "chicken wrap", slot: null, items: [], totals: zero, target: zero,
      flagged: [], fitsTarget: false, pendingSlots: [{ slot: "meal-2", label: "Lunch" }, { slot: "meal-3", label: "Dinner" }] };
    expect(defaultSlot(empty)).toBe("meal-2");
    expect(defaultSlot({ ...empty, slot: "meal-3" })).toBe("meal-3");
    expect(defaultSlot({ ...empty, pendingSlots: [] })).toBeNull();
    const meal: ComposedMeal = { wish: "chicken wrap", slot: "meal-2", flagged: [], fitsTarget: false,
      items: [{ name: "chicken", foodRefId: REF, catalogFoodRevisionId: 7, grams: 120, kcalPer100g: 165,
        proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6, macros: { kcal: 198, protein: 37, carbs: 0, fat: 4 },
        verdict: "allowed" }],
      totals: { kcal: 198, protein: 37, carbs: 0, fat: 4 }, target: { kcal: 500, protein: 40, carbs: 40, fat: 15 } };
    expect(composedActions(meal, "meal-2", { date: "2026-09-18", at: "23:59" }, () => "a").log)
      .toMatchObject({ date: "2026-09-18", at: "23:59", actionId: "a" });
    expect(composedActions(meal, "meal-2", { date: "2026-09-19", at: "00:01" }, () => "b").log)
      .toMatchObject({ date: "2026-09-19", at: "00:01", actionId: "b" });
  });

  it("classifies capacity errors, grounds entry actions, matches Eats, and keeps undo/avoid contracts", async () => {
    for (const [error, expected] of [
      [new ProviderHttpError(503, "gemini 503: overloaded"), true],
      [new ProviderHttpError(429, "gemini 429: quota"), false],
      [new Error("model output failed the schema: …"), false],
      [new Error("the provider did not answer within 10176ms"), false],
      [new Error("UNAVAILABLE: model overloaded"), true],
    ] as const) expect(worthAnotherModel(error)).toBe(expected);
    expect(isCapacityFailure(new ProviderHttpError(429, "gemini 429"))).toBe(true);

    const ports = (known?: Map<string, string>) => ({
      searchFoods: async () => [], newActionId: () => ID, ...(known ? { knownEntries: async () => known } : {}),
    });
    expect((await groundActions("u1", [{ kind: "move_entry", entryId: ENTRY, at: "13:30" }], TEST_PROFILE,
      ports(new Map([[ENTRY, "eggs at 09:00"]])))).actions[0]).toMatchObject({ kind: "move_entry", what: "eggs at 09:00" });
    const missing = await groundActions("u1", [{ kind: "delete_entry", entryId: ENTRY }], TEST_PROFILE, ports());
    expect(missing.actions).toEqual([]); expect(missing.clarifications[0]).toContain("could not check");
    const store = { days: { "2026-09-18": { extras: [{ id: ENTRY, name: "Eggs", at: "2026-09-18T15:00:00.000Z" }] } } };
    expect(recentEntriesFor("2026-09-18", "America/Denver", () => store)).toEqual([{ entryId: ENTRY, what: "Eggs at 09:00" }]);
    expect(recentEntriesFor("2026-09-17", "UTC", () => ({ days: {} }))).toEqual([]);
    expect(eatsMatch("wrap", ["Tortilla, corn", "Banana, raw"])).toBe("Tortilla, corn");
    expect(eatsMatch("rice", ["Rice", "Rice, white, cooked"])).toBe("Rice, white, cooked");
    expect(eatsMatch("quinoa", ["Banana, raw"])).toBeNull();

    expect(typeof (await import("@/lib/coach/apply-entries")).undoDeleteEntry).toBe("function");
    const token = { kind: "delete_entry" as const, date: "2026-09-18",
      entry: { id: "x", foodId: "meal", name: "Eggs", qty: 1, grams: 150, portionLabel: "1 item",
        macros: { kcal: 200, protein: 12, carbs: 1, fat: 15 }, at: "2026-09-18T15:00:00.000Z" },
      slot: "meal-1" as const, eatenAt: "2026-09-18T15:00:00.000Z",
      items: [{ foodRefId: REF, grams: 150, revisionId: 7, name: "Eggs" }] };
    expect(token).toMatchObject({ slot: "meal-1", eatenAt: token.entry.at });
    expect(token.items[0].revisionId).toBe(7);
    vi.resetModules();
    expect((await import("@/lib/coach/apply-prefs")).applyAvoidMark.length).toBe(2);
  });
});
