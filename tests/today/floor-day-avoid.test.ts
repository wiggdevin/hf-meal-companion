import { afterEach, describe, expect, it } from "vitest";
import { resolveDay } from "@/lib/resolve";
import { defaultSettings } from "@/lib/store";
import { FLOOR_DAY_MEALS } from "@/tests/today/floor-day-fixture";
import { StampedEligibleSet } from "@/lib/foods/eligible-client";
import { foodRulesEpoch, resetFoodRulesMemoryForTests } from "@/lib/foods/rules-epoch";
import { foodRulesKey } from "@/lib/foods/rule-marks";
import { EMPTY_PROFILE, evaluatePolicy, type PolicyEvidence } from "@/lib/policy/constraints";
import { preferenceMarks } from "@/lib/policy/preference-marks";
import type { Food } from "@/lib/foods";
import type { FoodComponent, RuleMark, Store, StoredDay } from "@/lib/types";
import { F } from "@/tests/helpers/meal-foods";
import { makeReadyStore } from "./_fixtures";

const DAY = "2026-10-06";
const floorMeal = FLOOR_DAY_MEALS.find((e) => e.slot === "meal-1")!;
const food = (id: string, name: string, status: Food["status"] = "eats"): Food => ({
  id, name, role: "protein", unit: "whole", perUnit: { protein: 6, carbs: 0, fat: 5 }, status, updatedAt: "2026-10-01",
});
const line = (name: string): FoodComponent => ({
  name, qty: 4, unit: "whole", role: "protein", macros: { kcal: 280, protein: 24, carbs: 0, fat: 20 },
});
const floorDaySaved = (components: FoodComponent[]): Partial<StoredDay> => ({
  floorDay: true, itemOverrides: { "meal-1": { baseMealId: floorMeal.id, title: floorMeal.name, components } },
});
const stamped = (ids: string[], marks: [string, RuleMark][] = []) =>
  new StampedEligibleSet(ids, new Map(marks), foodRulesKey(defaultSettings()), foodRulesEpoch());
const slotOf = (store: Store, id: string, eligible?: ReadonlySet<string>) =>
  resolveDay(store, DAY, 0, eligible).slots.find((e) => e.slot === id);
const readyStore = () => {
  const foods = [{ ...F.eggs, status: "avoid" as const }, F.yogurt, F.oats, F.toast, F.tuna, F.banana, F.rice, F.broccoli, F.oliveOil];
  return { store: makeReadyStore(foods), eligible: new Set(foods.filter((e) => e.status === "eats").map((e) => e.id)) };
};

afterEach(() => resetFoodRulesMemoryForTests());

describe("Floor Day honours Avoid (B105)", () => {
  it("marks Avoid, server-excluded, and unverified Floor Day lines while keeping the slot", () => {
    const store = makeReadyStore([food("eggs", "Eggs", "avoid")], [DAY, floorDaySaved([line("Eggs")])]);
    const day = resolveDay(store, DAY, 0, stamped(["eggs"]));
    expect(day.isFloorDay).toBe(true);
    const s1 = day.slots.find((e) => e.slot === "meal-1");
    expect(s1?.components.map((p) => p.name)).toEqual(["Eggs"]);
    expect(s1?.ruleMark).toEqual({ verdict: "blocked", reason: "Eggs is on your Avoid list." });
    expect(s1?.componentRuleMarks).toEqual([s1?.ruleMark]);
    const allergy: RuleMark = { verdict: "blocked", reason: "has egg, which your rules exclude." };
    const s2 = slotOf(makeReadyStore([food("eggs", "Eggs")], [DAY, floorDaySaved([line("Eggs"), line("Banana")])]),
      "meal-1", stamped([], [["eggs", allergy]]));
    expect(s2?.componentRuleMarks?.[0]).toEqual({ verdict: "blocked", reason: "Eggs has egg, which your rules exclude." });
    expect(s2?.componentRuleMarks?.[1]).toMatchObject({ verdict: "unknown" });
  });

  it("never substitutes FLOOR_DAY_MEALS on Floor Day or from a stored swap id", () => {
    const { store, eligible } = readyStore();
    const usual = resolveDay(store, DAY, 0, eligible);
    store.days[DAY] = { date: DAY, floorDay: true, swaps: { "meal-1": floorMeal.id } };
    const floor = resolveDay(store, DAY, 0, eligible);
    const templateIds = new Set(FLOOR_DAY_MEALS.map((e) => e.id));
    expect(floor.isFloorDay).toBe(true);
    expect(floor.slots.filter((s) => s.meal !== null).length).toBeGreaterThan(0);
    expect(floor.slots.map((s) => s.slot)).toEqual(usual.slots.map((s) => s.slot));
    for (const s of floor.slots) {
      expect(s.meal?.tags ?? []).not.toContain("floor-day");
      expect(templateIds.has(s.meal?.id ?? "")).toBe(false);
      expect(s.components.map((p) => p.name)).not.toContain(F.eggs.name);
    }
    expect(floor.slots.find((s) => s.slot === "meal-1")?.meal?.id).not.toBe(floorMeal.id);
  });
});

describe("low FODMAP on an uncategorised food (B221 F1)", () => {
  const evidence = {
    foodRefId: null, allergenTags: [], foodName: "Meatballs", category: null, onEatsList: true, onAvoidList: false,
  } satisfies PolicyEvidence;

  it("reads onion/garlic and beans as unknown unless categorized", () => {
    expect(preferenceMarks(["low_fodmap"], new Set(), evidence)).toEqual([
      { facet: "onion_garlic", source: "category", outcome: "unknown" },
      { facet: "beans", source: "category", outcome: "unknown" },
    ]);
    expect(evaluatePolicy({ ...EMPTY_PROFILE }, { ...evidence, preferenceFlags: ["low_fodmap"] }).verdict).toBe("unverified");
    expect(evaluatePolicy({ ...EMPTY_PROFILE }, { ...evidence, category: [], preferenceFlags: ["low_fodmap"] }).verdict).toBe("allowed");
    expect(evaluatePolicy({ ...EMPTY_PROFILE }, { ...evidence, category: ["beans"], preferenceFlags: ["low_fodmap"] }))
      .toMatchObject({ verdict: "blocked" });
  });
});
