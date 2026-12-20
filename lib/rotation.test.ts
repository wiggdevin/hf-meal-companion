import { describe, expect, it } from "vitest";
import { makeFood } from "@/tests/helpers/coloc/lib/_domain-helpers";
import { daysSinceEpoch, mealFor, mealsForDay, poolFor, rotationIndex } from "./rotation";

const f = (id: string, role: "protein" | "carb" | "fat") => makeFood(id, role, { noCook: true });
const foods = { p1: f("p1", "protein"), p2: f("p2", "protein"), c1: f("c1", "carb"),
  c2: f("c2", "carb"), f1: f("f1", "fat"), f2: f("f2", "fat") };

describe("date rotation and variety", () => {
  it.each<[string, () => void]>([
    ["handles dates either side of the epoch", () =>
      expect([daysSinceEpoch("2026-01-01"), daysSinceEpoch("2025-12-31"), rotationIndex("2025-12-31", 3)]).toEqual([0, -1, 2])],
    ["never falls back to bundled meals for an account slot", () =>
      expect([poolFor("rest", "meal-1", {}), mealFor("2026-09-20", "meal-1", { foods: {} })]).toEqual([[], null])],
    ["requires an eats food in every macro role", () => {
      expect(poolFor("rest", "meal-1", { p1: foods.p1, c1: foods.c1 })).toEqual([]);
      expect(poolFor("rest", "meal-1", foods).length).toBeGreaterThan(0);
    }],
    ["is deterministic for explicit account foods", () => {
      const first = mealsForDay("2026-09-20", undefined, "rest", foods);
      expect([mealsForDay("2026-09-20", undefined, "rest", foods),
        first.filter((e) => e.slot.startsWith("meal-")).length]).toEqual([first, 3]);
    }],
    ["respects composed swap within Eats", () => {
      const stored = { date: "2026-09-20", swaps: { "meal-1": "compose:p2+c2+f2" } };
      expect(mealFor("2026-09-20", "meal-1", { dayType: "rest", foods, stored })?.id).toBe("compose:p2+c2+f2");
    }],
    ["no ingredient appears 3+ times in one day over 60 days", () => {
      const bad = Array.from({ length: 60 }, (_, i) => {
        const d = new Date(Date.UTC(2026, 8, 8 + i)).toISOString().slice(0, 10);
        const counts = new Map<string, number>();
        for (const { meal } of mealsForDay(d)) {
          for (const c of meal.components) if (c.role !== "free") counts.set(c.name, (counts.get(c.name) ?? 0) + 1);
        }
        const dupes = [...counts.entries()].filter(([, n]) => n >= 3).map(([n, c]) => `${n}x${c}`);
        return dupes.length ? `${d}: ${dupes.join(", ")}` : null;
      }).filter(Boolean);
      expect(bad).toEqual([]);
    }],
    ["does not advance slots in lockstep", () =>
      expect(new Set((["meal-1", "meal-2", "meal-3"] as const).map((s) => rotationIndex("2026-09-08", 6, s))).size).toBe(3)],
    ["is deterministic for date and slot", () =>
      expect(rotationIndex("2026-09-08", 6, "meal-2")).toBe(rotationIndex("2026-09-08", 6, "meal-2"))],
  ])("%s", (_l, run) => run());
});
