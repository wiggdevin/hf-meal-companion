import { describe, expect, it } from "vitest";
import { renderToStaticMarkup as html } from "react-dom/server";
import DayNutrients from "@/components/DayNutrients";
import type { LoggedFood, Macros, ResolvedDay } from "@/lib/types";
import type { NutrientValue } from "@/lib/nutrients/snapshot";

const WOMAN = { sex: "female" as const, birthYear: 2000 };
const ZERO: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
const dayWith = (fiber: number | null): ResolvedDay => ({
  date: "2026-09-20", dayType: "rest", isFloorDay: false, targets: null, slots: [], consumed: ZERO, waterCups: 0,
  extras: [{
    id: "e1", foodId: "f1", name: "Bowl", portionLabel: "bowl", qty: 1, grams: 200, macros: ZERO,
    at: "2026-09-20T12:00:00.000Z",
    items: [{
      id: "i0", seq: 1, food_ref_id: "r0", grams: 100, qty: 1, unit: "portion", foodId: "f0", name: "Bowl",
      portionLabel: "bowl", macros: ZERO,
      snapshot: { fiber_total: { amount: fiber, unit: "g", basis: "per_100g", source: "catalog", source_version: "1", revision_id: 1 } } as Record<string, NutrientValue>,
    }],
  }] as unknown as LoggedFood[],
});

describe("DayNutrients", () => {
  it("stays hidden on a day with nothing measured", () => {
    expect(html(<DayNutrients day={{ ...dayWith(null), extras: [] }} profile={WOMAN} />)).toBe("");
  });
  it.each([
    ["under", 24, "Under the 25 g reference"],
    ["at", 25, "At or above the 25 g reference"],
    ["shown as 25.0 g", 24.96, "At or above the 25 g reference"],
    ["over", 40, "At or above the 25 g reference"],
  ])("reads a %s day off %s g of fibre", (_state, fiber, copy) => {
    expect(html(<DayNutrients day={dayWith(fiber as number)} profile={WOMAN} />)).toContain(copy as string);
  });
  it("reports unknown fibre without zero and counts micro coverage", () => {
    const unknown = html(<DayNutrients day={dayWith(null)} profile={WOMAN} />);
    expect(unknown).toContain("No fibre logged yet");
    expect(unknown).not.toContain("0 g");
    expect(html(<DayNutrients day={dayWith(22)} profile={WOMAN} />)).toMatch(/\d+ of \d+ nutrients have data today/);
  });
});
