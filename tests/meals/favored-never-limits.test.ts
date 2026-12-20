// Phase 18 §9: Favored favors and never limits; any date renders a complete day with no Favored foods.
import { describe, expect, it } from "vitest";
import { StampedEligibleSet } from "@/lib/foods/eligible-client";
import { foodRulesKey } from "@/lib/foods/rule-marks";
import { foodRulesEpoch } from "@/lib/foods/rules-epoch";
import { resolveDay } from "@/lib/resolve";
import { defaultSettings } from "@/lib/store";
import type { Store } from "@/lib/types";
import { device } from "@/tests/helpers/open-snapshot";
import { CHICKEN, layoutDay, TOFU, wireOpen, YOGURT } from "./_fixtures";
import { datesFrom, FOUR_SLOTS, poolIdsOf } from "./_helpers";
describe("W8 acceptance 4 & open account resolveDay with no Favored foods", () => {
  it("3 Favored proteins over 4 slots and 14 dates fill every slot and use non-Favored foods", () => {
    const favored = [CHICKEN, YOGURT, TOFU], open = wireOpen({ favored }, favored);
    const local = device(favored).foods, favIds = new Set(favored.map((r) => r.food.id)); let nonFav = 0, favUsed = 0;
    for (const d of datesFrom("2026-10-06", 14)) {
      const plan = layoutDay(d, open, local, FOUR_SLOTS), ids = poolIdsOf(open, plan.meals);
      expect([d, plan.shortages, plan.meals.length]).toEqual([d, [], 4]);
      nonFav += ids.filter((id) => !favIds.has(id)).length; favUsed += ids.filter((id) => favIds.has(id)).length;
    }
    expect(nonFav > 0 && favUsed > 0).toBe(true);
  });
  it("fills 30 dates, keeps exact match clear vs near-name unknown, and blocks closed/revoked sets", () => {
    const targets = { revision: 3, training: { kcal: 2100, protein: 140, carbs: 220, fat: 70 },
      rest: { kcal: 2000, protein: 140, carbs: 200, fat: 67 }, pins: { trainingKcal: null, restKcal: null, proteinG: null } };
    const setup = (epochDelta = 0) => {
      const value: Store = { version: 1, firstOpenedAt: "2026-09-20T12:00:00Z", days: {}, foods: {},
        settings: { ...defaultSettings(), trainingWeekdays: [1], activeTargetProfile: targets, ruleReviewReady: true } };
      const open = wireOpen();
      const set = new StampedEligibleSet(Object.keys(open.foods), new Map(), foodRulesKey(value.settings),
        foodRulesEpoch() + epochDelta, open.evidence, Date.now(), undefined, new Map(), open);
      return { value, open, set };
    };
    const { value, open, set } = setup();
    const closed = new StampedEligibleSet([], new Map(), foodRulesKey(value.settings), foodRulesEpoch(), undefined);
    for (const d of datesFrom("2026-10-06", 30)) {
      const day = resolveDay(value, d, 0, set);
      expect([d, day.slots.length > 0, day.slots.filter((s) => s.meal === null).map((s) => s.slot),
        day.slots.every((s) => (s.componentRuleMarks ?? []).every((m) => m === null)),
        resolveDay(value, d, 0, closed).slots.every((s) => s.meal === null)]).toEqual([d, true, [], true, true]);
    }
    const admitted = Object.values(open.foods)[0];
    const line = (name: string) => ({ name, qty: 100, unit: "g" as const, role: "protein" as const,
      macros: { kcal: 150, protein: 20, carbs: 0, fat: 5 } });
    value.days["2026-10-06"] = { date: "2026-10-06", itemOverrides: { "meal-1": { baseMealId: null, title: "Mine",
      components: [line(admitted.name), line(`${admitted.name.split(",")[0]}, breaded and fried`)] } } };
    const marks = resolveDay(value, "2026-10-06", 0, set).slots.find((r) => r.slot === "meal-1")!.componentRuleMarks;
    const revoked = setup(-1);
    expect([marks?.[0], marks?.[1]?.verdict,
      resolveDay(revoked.value, "2026-10-06", 0, revoked.set).slots.every((s) => s.meal === null)])
      .toEqual([null, "unknown", true]);
  });
});
