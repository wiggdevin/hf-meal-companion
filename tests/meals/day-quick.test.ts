// A061: Quick meals dates pick <=15m fitting plates. W11: focus honors (fits, coverage, score). W102: shortage copy.
import { describe, expect, it } from "vitest";
import type { Food } from "@/lib/foods";
import { planMealsForDay } from "@/lib/foods/layout-plan";
import { STARTERS, starterFood } from "@/lib/foods/starter";
import { planDay, type DaySlot, type QuickRanking } from "@/lib/meals/day";
import { foodKey } from "@/lib/meals/parts";
import { rankPlates, type FocusRanking, type Plate, type PlateInput } from "@/lib/meals/plate";
import { shortageReason } from "@/lib/meals/templates";
import { plateMinutes, QUICK_MINUTES } from "@/lib/plan/prep-minutes";
import { coverageOf } from "@/lib/shopping/focus";
import type { SlotId } from "@/lib/types";
import { BREAKFAST, eats, F, MAIN } from "@/tests/helpers/meal-foods";
import { datesFrom } from "./_helpers";
const QUICK: QuickRanking = { maxMinutes: QUICK_MINUTES, minutesOf: plateMinutes };
const quickFit = (p: Plate) => p.fits && plateMinutes(p.rows.map((r) => r.food)) <= QUICK_MINUTES;
const quickDay = (d: string, s: DaySlot[], f: Record<string, Food>) =>
  planDay(d, s, f, undefined, undefined, undefined, undefined, undefined, undefined, QUICK);
const focusOver = (used: Set<string>): FocusRanking => ({ coverageOf: (items) => coverageOf(items, used) });
const SLOTS: DaySlot[] = [{ id: "meal-1", target: BREAKFAST, clock: "07:30" },
  { id: "meal-2", target: MAIN, clock: "12:30" }, { id: "meal-3", target: MAIN, clock: "19:00" }];
const MIXED = eats(F.eggs, F.yogurt, F.oats, F.toast, F.tuna, F.chicken, F.tofu, F.banana, F.rice,
  F.broccoli, F.oliveOil, F.bread, F.tomato, F.lentils);
const DATES = datesFrom("2026-10-01", 30);
describe("A061 quick meals, W102 shortage copy, and W11 shopping focus", () => {
  it("leaves a day alone when all its meals are quick already", () => {
    const few = ["tofu-firm", "egg-whole-large", "greek-yogurt-plain-nonfat", "white-bread", "green-beans-cooked", "edamame-cooked", "banana", "blueberries", "almonds"];
    const pool = Object.fromEntries(STARTERS.filter((s) => few.includes(s.id)).map((s) => [s.id, starterFood(s.id, "eats")]));
    expect(Object.keys(pool)).toHaveLength(few.length);
    const names = (day: ReturnType<typeof planDay>) => day.plates.map(({ plate }) => plate.name);
    const quickAlready = datesFrom("2027-01-01", 60).filter((d) => planDay(d, SLOTS, pool).plates.every(({ plate }) => quickFit(plate)));
    expect(quickAlready.length).toBeGreaterThan(10);
    for (const d of quickAlready) expect(names(quickDay(d, SLOTS, pool)), d).toEqual(names(planDay(d, SLOTS, pool)));
  });

  it("picks quick fitting plates, preserves protein/pool/byte-identity, and keys planMealsForDay memo", () => {
    const pool = new Set(Object.keys(MIXED)); let swapped = 0;
    for (const d of DATES) {
      const plain = planDay(d, SLOTS, MIXED), quick = quickDay(d, SLOTS, MIXED);
      const cnt = (rows: typeof plain.plates) => rows.filter(({ plate }) => quickFit(plate)).length;
      expect([quick.plates.map((r) => r.slot), cnt(quick.plates) >= cnt(plain.plates)])
        .toEqual([plain.plates.map((r) => r.slot), true]);
      quick.plates.forEach(({ slot, plate }, i) => {
        const before = plain.plates[i].plate, row = SLOTS[i];
        if (!quickFit(before) && quickFit(plate)) swapped += 1;
        if (rankPlates({ date: d, slot, occasion: plate.occasion, target: row.target, foods: Object.values(MIXED) })
          .plates.some(quickFit)) expect(quickFit(plate), `${d} ${slot}`).toBe(true);
        if (before.fits) expect(plate.fits, `${d} ${plate.name}`).toBe(true);
        if (before.macros.protein >= row.target.protein * 0.9) {
          expect(plate.macros.protein).toBeGreaterThanOrEqual(row.target.protein * 0.9);
        }
        for (const item of plate.rows) expect(pool.has(item.food.id)).toBe(true);
      });
    }
    expect(swapped).toBeGreaterThan(0);
    const slow = eats(F.chicken, F.lentils, F.rice, F.broccoli, F.oliveOil);
    for (const d of DATES.slice(0, 7)) {
      const plain = planDay(d, SLOTS.slice(1), slow);
      expect([plain.plates.some(({ plate }) => quickFit(plate)), JSON.stringify(quickDay(d, SLOTS.slice(1), slow))])
        .toEqual([false, JSON.stringify(plain)]);
      if (d < DATES[5]) {
        expect([JSON.stringify(planDay(d, SLOTS, MIXED, undefined, undefined, undefined, undefined, undefined,
          undefined, undefined)), JSON.stringify(planMealsForDay(d, SLOTS, MIXED, undefined, undefined, undefined, undefined,
          null, false))]).toEqual([JSON.stringify(planDay(d, SLOTS, MIXED)), JSON.stringify(planMealsForDay(d, SLOTS, MIXED))]);
      }
    }
    const ch = DATES.find((d) => JSON.stringify(planDay(d, SLOTS, MIXED)) !== JSON.stringify(quickDay(d, SLOTS, MIXED)))!;
    const pM = planMealsForDay(ch, SLOTS, MIXED);
    const qM = planMealsForDay(ch, SLOTS, MIXED, undefined, undefined, undefined, undefined, null, true);
    expect([qM.meals.map((m) => m.meal.name).join() !== pM.meals.map((m) => m.meal.name).join(),
      qM.meals.map((m) => m.meal.name), planMealsForDay(ch, SLOTS, MIXED)])
      .toEqual([true, quickDay(ch, SLOTS, MIXED).plates.map((p) => p.plate.name), pM]);
    const one: DaySlot[] = [{ id: "meal-2", target: MAIN, clock: "12:30" }];
    const base = eats(F.chicken, F.tuna, F.bread, F.broccoli, F.rice, F.oliveOil);
    const run = (f: Record<string, Food>) => planMealsForDay("2026-10-21", one, f, undefined, undefined, undefined,
      undefined, undefined, true).meals.map((m) => m.meal.name);
    run({ ...base, [F.chicken.id]: { ...base[F.chicken.id], noCook: true } });
    expect(run(base)).toEqual(quickDay("2026-10-21", one, base).plates.map((p) => p.plate.name));
  });
  it("avoids slow reshuffles, shares quick anchor, prevents adjacent repeats, allows quick snacks, and varies copy", () => {
    const even = { kcal: 600, protein: 40, carbs: 60, fat: 18 };
    const evenS: DaySlot[] = ["07:30", "12:30", "19:00"].map((c, i) => ({ id: `meal-${i + 1}` as SlotId, target: even, clock: c }));
    const evenF = eats(F.tuna, F.lentils, F.rice, F.broccoli, F.oliveOil, F.oats, F.banana);
    for (const [pool, rows] of [[evenF, evenS], [MIXED, SLOTS]] as const) for (const d of DATES) {
      const plain = planDay(d, rows, pool);
      quickDay(d, [...rows], pool).plates.forEach(({ plate }, i) => {
        if (!quickFit(plate)) expect(plate, `${d} ${plate.name}`).toEqual(plain.plates[i].plate); });
    }
    const one: DaySlot[] = [{ id: "meal-2", target: MAIN, clock: "12:30" }];
    const tunaP = eats(F.tuna, F.rice, F.bread, F.broccoli, F.oliveOil);
    const slowDate = DATES.find((d) => !quickFit(planDay(d, one, tunaP).plates[0].plate))!;
    const p1 = planDay(slowDate, one, tunaP).plates[0].plate, q1 = quickDay(slowDate, one, tunaP).plates[0].plate;
    expect([quickFit(p1), rankPlates({ date: slowDate, slot: "meal-2", occasion: p1.occasion, target: MAIN,
      foods: Object.values(tunaP) }).plates.some(quickFit), q1.anchorKey, quickFit(q1)]).toEqual([false, true, p1.anchorKey, true]);
    const trio: DaySlot[] = ["12:30", "17:00", "19:00"].map((c, i) => ({ id: `meal-${i + 2}` as SlotId, target: MAIN, clock: c }));
    const trioF = eats(F.chicken, F.lentils, F.tuna, F.rice, F.bread, F.broccoli, F.oliveOil);
    for (const d of DATES) {
      const pK = planDay(d, trio, trioF).plates.map((p) => p.plate.anchorKey);
      const qK = quickDay(d, trio, trioF).plates.map((p) => p.plate.anchorKey);
      if (!pK.some((k, i) => i > 0 && k === pK[i - 1])) {
        expect(qK.some((k, i) => i > 0 && k === qK[i - 1]), `${d} ${qK.join(",")}`).toBe(false);
      }
    }
    const sT = { kcal: 250, protein: 5, carbs: 30, fat: 12 }, sF = eats(F.lentils, F.banana, F.almonds);
    const hasQ = (d: string) => rankPlates({ date: d, slot: "meal-4", occasion: "snack", target: sT,
      foods: Object.values(sF) }).plates.some((p) => p.anchorKey === null && quickFit(p));
    const sD = DATES.find((d) => hasQ(d) && !quickFit(planDay(d, [{ id: "meal-4", target: sT, clock: "15:30" }], sF).plates[0].plate))!;
    const [single] = quickDay(sD, [{ id: "meal-4", target: sT, clock: "15:30" }], sF).plates;
    const pair = quickDay(DATES.find(hasQ)!, [{ id: "meal-4", target: sT, clock: "15:00" },
      { id: "meal-5", target: sT, clock: "16:30" }], sF).plates;
    expect([single.plate.anchorKey, quickFit(single.plate), pair.length,
      pair.every(({ plate }) => plate.occasion === "snack" && quickFit(plate)),
      shortageReason("dinner", ["starch"]), /favor/i.test(shortageReason("dinner", ["starch"], "closed")),
      shortageReason("dinner", ["starch"], "open")]).toEqual([null, true, 2, true,
      "No dinner starch fits yet — try another food", false,
      "No dinner starch fits yet — try another food or Favor one you like"]);
  });
  it("W11 ranks covered plates first across rankPlates and planDay search/assignment paths", () => {
    const D = "2026-10-05", pF = eats(F.chicken, F.tuna, F.rice, F.broccoli, F.oliveOil, F.avocado);
    const base: Omit<PlateInput, "focus"> = { date: D, slot: "meal-2", occasion: "lunch", target: MAIN, foods: pF };
    const plainP = rankPlates(base), fitP = plainP.plates.filter((p) => p.fits);
    const bestP = rankPlates({ ...base, focus: focusOver(new Set(Object.values(pF).map(foodKey)
      .filter((k) => k !== fitP[0].anchorKey))) }).plates[0];
    const part = rankPlates({ ...base, focus: focusOver(new Set([foodKey(F.chicken), foodKey(F.rice)])) }).plates
      .filter((p) => p.fits), covs = part.map((p) => p.coverage ?? 0);
    expect([plainP.plates.every((p) => p.coverage === undefined), fitP.length > 1, bestP.fits, bestP.coverage,
      bestP.anchorKey !== fitP[0].anchorKey, part.length > 1, covs])
      .toEqual([true, true, true, 1, true, true, [...covs].sort((a, b) => b - a)]);
    const foods = eats(F.chicken, F.tuna, F.lentils, F.tofu, F.rice, F.broccoli, F.oliveOil, F.avocado);
    const s2: DaySlot[] = [{ id: "meal-2", target: MAIN, clock: "12:30" }, { id: "meal-3", target: MAIN, clock: "19:00" }];
    const plainD = planDay(D, s2, foods);
    const focus = focusOver(new Set(Object.values(foods).map(foodKey).filter((k) => k !== foodKey(F.chicken))));
    const foc = planDay(D, s2, foods, undefined, undefined, undefined, undefined, focus);
    expect([plainD.plates[0].plate.anchorKey, foc.plates.length]).toEqual([foodKey(F.chicken), 2]);
    for (const { slot, plate } of foc.plates) {
      const top = rankPlates({ date: D, slot, occasion: plate.occasion, target: MAIN, foods: Object.values(foods), focus }).plates[0];
      expect([plate.anchorKey !== foodKey(F.chicken), plate.fits, plate.coverage]).toEqual([true, top.fits, top.coverage ?? 0]);
    }
    const pA = plainD.plates.map((p) => p.plate.anchorKey);
    const one = planDay(D, s2, foods, undefined, undefined, undefined, undefined,
      focusOver(new Set(Object.values(foods).map(foodKey).filter((k) => !pA.includes(k)))));
    const many = eats(F.chicken, F.tuna, F.lentils, F.tofu, F.quorn, F.chickpeas, F.blackBeans, F.dal,
      F.paneer, F.eggs, F.rice, F.broccoli, F.oliveOil, F.avocado);
    const six: DaySlot[] = ["07:00", "10:00", "12:30", "15:00", "18:00", "20:30"]
      .map((c, i) => ({ id: `meal-${i + 1}` as SlotId, target: MAIN, clock: c, occasion: "lunch" as const }));
    const mFoc = focusOver(new Set(Object.values(many).map(foodKey)
      .filter((k) => k !== foodKey(F.chicken) && k !== foodKey(F.tuna))));
    const full = new Set(rankPlates({ date: D, slot: "meal-1", occasion: "lunch", target: MAIN,
      foods: Object.values(many), focus: mFoc }).plates.filter((p) => p.fits && p.coverage === 1).map((p) => p.anchorKey));
    const big = planDay(D, six, many, undefined, undefined, undefined, undefined, mFoc);
    expect([one.plates.map((p) => p.plate.coverage).includes(1), new Set(one.plates.map((p) => p.plate.anchorKey)).size,
      full.size > 1, big.plates.filter((p) => p.plate.fits && p.plate.coverage === 1).length,
      new Set(big.plates.map((p) => p.plate.anchorKey)).size,
      JSON.stringify(planDay(D, s2, foods, undefined, undefined, undefined, undefined, undefined))])
      .toEqual([true, 2, true, Math.min(six.length, full.size), big.plates.length, JSON.stringify(plainD)]);
  });
});
