/**
 * JADOS Lane C (plan §03 "Prototype reminders, 3→5 meals …"): moving an account from 3 to 5 meals
 * a day through `resolveDay`, the phone's one entry for a day.
 *
 * Reading of "pins kept" (an assumption, stated in the Lane C report): the account's authored
 * per-slot content (`days[date].itemOverrides`, a meal the person set by hand) and the target
 * revision's numbers both survive the change. "No duplicates": slot ids are unique and no two
 * generated slots on one day serve the same set of foods (JC-004 records where that fails). "Complete": every slot shows a meal or a
 * named shortage, on every date.
 */
import { describe, expect, it } from "vitest";
import { generatedShortagesForDay, resolveDay } from "@/lib/resolve";
import { defaultStore } from "@/lib/store";
import type { FoodComponent, Store } from "@/lib/types";
import { closedEligible, dates } from "@/scripts/ranking/jados-core";
import { COHORTS, PANTRY } from "@/tests/fixtures/jados-ranking/cohorts";
import { breaches } from "@/tests/fixtures/jados-ranking/oracle";

const macros = { kcal: 2000, protein: 140, carbs: 220, fat: 65 };
const DATES = dates("2026-12-14", 30);

function account(cohortId: string, mealsPerDay: number): { store: Store; eligible: Set<string> } {
  const rules = COHORTS.find((row) => row.id === cohortId)!;
  const foods = closedEligible(rules, PANTRY).eligible;
  const store = defaultStore();
  store.foods = Object.fromEntries(foods.map((food) => [food.id, { ...food }]));
  store.settings = { ...store.settings, onboardedAt: "2026-11-30T12:00:00Z", trainingWeekdays: [],
    ruleReviewReady: true, mealsPerDay, activeTargetProfile: { revision: 1, training: macros, rest: macros,
      pins: { trainingKcal: 2000, restKcal: 2000, proteinG: 140 } } } as Store["settings"];
  return { store, eligible: new Set(foods.map((food) => food.id)) };
}

const PORRIDGE: FoodComponent = { name: "My overnight oats", qty: 1, unit: "whole", role: "free",
  macros: { kcal: 420, protein: 24, carbs: 58, fat: 10 } };

const foodSet = (components: FoodComponent[]) => components.map((part) => part.name).sort().join(" + ");

/** Repeat days out of 30 at 3, 4 and 5 meals, measured on the base commit (JC-004). */
const VEGAN_REPEATS = [0, 2, 30];
const VEGETARIAN_REPEATS = [0, 30, 30];
const PESCATARIAN_REPEATS = [0, 0, 1];

/** Days, among `days`, on which two generated slots serve the same set of foods. */
function repeatDays(cohortId: string, count: number, days: readonly string[]): string[] {
  const { store, eligible } = account(cohortId, count);
  return days.filter((date) => {
    const sets = resolveDay(store, date, 0, eligible).slots.filter((slot) => slot.meal !== null)
      .map((slot) => foodSet(slot.components));
    return new Set(sets).size < sets.length;
  });
}

const COHORT_IDS = ["open-control", "vegan", "vegetarian", "gluten", "peanut", "pescatarian-gluten-peanut"];

describe.each(COHORT_IDS)("%s account: 3 → 5 meals", (cohortId) => {
  it("30 dates at 3 and 5 meals: unique slots, every slot complete, no rule breach", () => {
    const rules = COHORTS.find((row) => row.id === cohortId)!;
    for (const count of [3, 5]) {
      const { store, eligible } = account(cohortId, count);
      for (const date of DATES) {
        const day = resolveDay(store, date, 0, eligible);
        expect(day.slots).toHaveLength(count);
        expect(new Set(day.slots.map((slot) => slot.slot)).size).toBe(count);
        const shortages = generatedShortagesForDay(store, date, eligible);
        const generated = day.slots.filter((slot) => slot.meal !== null);
        for (const slot of day.slots) expect(slot.meal !== null || shortages?.[slot.slot] !== undefined).toBe(true);
        expect(breaches(rules.oracle, generated.flatMap((slot) => slot.components.map((part) => part.name)))).toEqual([]);
        expect(generated.length).toBeGreaterThan(0);
      }
    }
  });

  it("the authored meal and the target revision survive the change", () => {
    const three = account(cohortId, 3);
    const five = account(cohortId, 5);
    const date = DATES[3];
    for (const { store } of [three, five]) {
      store.days[date] = { date, itemOverrides: { "meal-1": { baseMealId: "suggested:x", title: "My oats",
        components: [PORRIDGE], followPlan: false } } };
    }
    const before = resolveDay(three.store, date, 0, three.eligible);
    const after = resolveDay(five.store, date, 0, five.eligible);
    const pinned = (day: typeof before) => day.slots.find((slot) => slot.slot === "meal-1")!;
    expect(pinned(after).components).toEqual([PORRIDGE]);
    expect(pinned(after).meal?.name).toBe(pinned(before).meal?.name);
    expect(after.targets).toEqual(before.targets);
    // The day's protein is the revision's, whatever the meal count.
    expect(after.targets?.protein).toBe(macros.protein);
  });
});

describe("no repeated plate on one day", () => {
  it.each(["open-control", "gluten", "peanut"])("%s: no day repeats a plate at 3, 4 or 5 meals", (cohortId) => {
    for (const count of [3, 4, 5]) expect([count, repeatDays(cohortId, count, DATES)]).toEqual([count, []]);
  });

  it("control (current behaviour): plant-based accounts repeat a plate as meals grow", () => {
    const counts = (cohortId: string) => [3, 4, 5].map((count) => repeatDays(cohortId, count, DATES).length);
    expect(counts("vegan")).toEqual(VEGAN_REPEATS);
    expect(counts("vegetarian")).toEqual(VEGETARIAN_REPEATS);
    expect(counts("pescatarian-gluten-peanut")).toEqual(PESCATARIAN_REPEATS);
  });

  it.fails("JC-004 a vegan or vegetarian account at 4 or 5 meals never gets the same plate twice on one day", () => {
    for (const cohortId of ["vegan", "vegetarian"]) {
      for (const count of [4, 5]) expect([cohortId, count, repeatDays(cohortId, count, DATES)]).toEqual([cohortId, count, []]);
    }
  });
});
