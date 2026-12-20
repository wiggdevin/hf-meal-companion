import { expect, it } from "vitest";
import { toDayContext } from "@/lib/server/day-context";
import type { ResolvedDay } from "@/lib/types";
const day = (consumed: ResolvedDay["consumed"]) => ({
  date: "2026-10-04", dayType: "rest", isFloorDay: false,
  targets: { kcal: 1891, protein: 195, carbs: 154, fat: 55 }, slots: [], extras: [], consumed, waterCups: 0,
}) as ResolvedDay;
it("enables meal prep only for a resolved slot with clear rule marks", () => {
  const input = day({ kcal: 0, protein: 0, carbs: 0, fat: 0 });
  const blocked = { verdict: "blocked" as const, reason: "Food rule" };
  const macros = { kcal: 541, protein: 52, carbs: 56, fat: 13 };
  const base: ResolvedDay["slots"][number] = {
    slot: "meal-1", time: "12:00", label: "Lunch", components: [], macros, eaten: false,
    meal: { id: "lunch", name: "Lunch", slot: "meal-1", components: [], macros, prepMinutes: 10, tags: [] },
  };
  input.slots = [base, { ...base, ruleMark: null }, { ...base, ruleMark: blocked },
    { ...base, ruleMark: null, componentRuleMarks: [blocked] }];
  expect(toDayContext(input, "UTC", []).slots.map((s) => s.prepAllowed)).toEqual([false, true, false, false]);
});
it("fits remaining macros inside kcal left and leaves fitting days unchanged", () => {
  const over = toDayContext(day({ kcal: 1669, protein: 122, carbs: 136, fat: 71 }), "America/Denver", []);
  expect(over.remaining).toEqual({ kcal: 222, protein: 56, carbs: 0, fat: 0 });
  expect(over.stillToEat).toBe("222 kcal left, 56 g protein, 0 g carbs, 0 g fat");
  expect(toDayContext(day({ kcal: 495, protein: 40, carbs: 50, fat: 15 }), "America/Denver", []).remaining)
    .toEqual({ kcal: 1396, protein: 155, carbs: 104, fat: 40 });
});
