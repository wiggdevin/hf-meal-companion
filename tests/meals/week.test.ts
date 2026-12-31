// The week planner: never worse than seven day plans, and only plates that `rankPlates` allows.
import { describe, expect, it } from "vitest";
import { baseFoodName } from "@/lib/foods/base-name";
import { STARTERS, starterFood } from "@/lib/foods/starter";
import { planDay, rankDay } from "@/lib/meals/day";
import { livePool } from "@/lib/meals/open-world";
import { isDry } from "@/lib/meals/plate";
import { QUICK_PLATES } from "@/lib/foods/layout-plan";
import { quickFit } from "@/lib/meals/day";
import { MAX_PER_MAIN, planWeek, poorer, weekProblem, type WeekPlan, type WeekPlanInput } from "@/lib/meals/week";
import { searchWeek, weekCost, weekTotal, weekWeights, type WeekProblem } from "@/lib/meals/week-search";
import { familyKey, weekKey } from "@/lib/shopping/week/foods";
import { closedEligible, openInputsFor, slotsFor } from "@/scripts/ranking/jados-core";
import { PANTRY } from "@/tests/fixtures/jados-ranking/cohorts";
import { cohortById } from "./_fixtures";
import { datesFrom, rng } from "./_helpers";

type Input = WeekPlanInput & { evidence?: Exclude<WeekPlanInput["evidence"], null> };
const week = (count: number, start = "2026-11-02") => datesFrom(start, 7).map((date) => ({ date, slots: slotsFor(count) }));
const closed = (id: string, count: number): Input => ({ days: week(count), foods: closedEligible(cohortById(id), PANTRY).eligible });
const wide = (id: string, count: number): Input => {
  const open = openInputsFor(cohortById(id));
  return { days: week(count), foods: livePool(open, {}), evidence: open.evidence, taste: open.taste, open: open.ranking };
};
const INPUTS: [string, Input][] = [
  ["a closed list, 3 meals", closed("open-control", 3)], ["a vegan closed list, 5 meals", closed("vegan", 5)],
  ["an open world, 4 meals", wide("open-control", 4)], ["an open world with gluten out, 5 meals", wide("gluten", 5)],
];
const platesOf = (plan: WeekPlan) => plan.days.flatMap((d) => d.plates.map((p) => p.plate));
const toBuy = (plan: WeekPlan) => new Set(platesOf(plan).flatMap((p) => p.rows.map((r) => weekKey(r.food.name)))).size;

describe("planWeek", () => {
  it.each(INPUTS)("%s: keeps every fit, uses ranked plates only, and beats seven day plans", (_name, input) => {
    const plan = planWeek(input), days = input.days.map((d) =>
      planDay(d.date, d.slots, input.foods, undefined, input.evidence, input.taste, input.open));
    plan.days.forEach((day, i) => {
      expect([day.date, day.plates.map((p) => p.slot), day.shortages]).toEqual([input.days[i].date, days[i].plates.map((p) => p.slot), days[i].shortages]);
      const ranked = rankDay(day.date, input.days[i].slots, input.foods, undefined, input.evidence, input.taste, input.open);
      day.plates.forEach(({ slot, plate }, k) => {
        expect(ranked.find((r) => r.slot.id === slot)!.plates).toContainEqual(plate);
        if (days[i].plates[k].plate.fits) expect([day.date, slot, plate.fits]).toEqual([day.date, slot, true]);
      });
      expect(day.misses.map((m) => m.slot)).toEqual(day.plates.filter((p) => !p.plate.fits).map((p) => p.slot));
    });
    const { problem } = weekProblem(input), w = weekWeights(problem);
    expect(weekTotal(plan.cost, w)).toBeLessThan(weekTotal(plan.dayByDay, w));
    expect(plan.cost.repeats).toBeLessThan(plan.dayByDay.repeats);
  });

  it("keeps a main food under its cap and off back-to-back days, and the vegetable on the plate", () => {
    const input = wide("open-control", 4), plan = planWeek(input), uses = new Map<string, number>();
    const mainOf = (d: number, i: number) => { const { anchor } = plan.days[d].plates[i].plate; return anchor ? familyKey(anchor.name) : null; };
    plan.days.forEach((day, d) => day.plates.forEach((_, i) => {
      const main = mainOf(d, i);
      if (!main) return;
      uses.set(main, (uses.get(main) ?? 0) + 1);
      if (d > 0) expect([day.date, main]).not.toEqual([day.date, mainOf(d - 1, i)]);
    }));
    expect([plan.cost.repeats, Math.max(...uses.values()) <= MAX_PER_MAIN]).toEqual([0, true]);
    const mains = platesOf(plan).filter((p) => p.template === "main");
    expect(mains.filter((p) => p.rows.some((r) => r.part === "veg")).length / mains.length).toBeGreaterThan(0.95);
    const alone: WeekPlan = { ...plan, days: input.days.map((d) => ({ date: d.date,
      ...planDay(d.date, d.slots, input.foods, undefined, input.evidence, input.taste, input.open) })) };
    expect(toBuy(plan)).toBeLessThan(toBuy(alone));
    expect(planWeek({ ...input, maxPerMain: 1 }).cost.repeats).toBeGreaterThan(0);
  });

  it("never serves one plate twice in a day, or takes the fat or the vegetable off a meal, to buy less", () => {
    const all = STARTERS.filter((s) => s.default).map((s) => starterFood(s.id, "eats")), first = [0, 0, 0], after = [0, 0, 0];
    for (const [count, start, eggs] of [[3, "2027-01-04", true], [3, "2027-01-04", false], [4, "2027-01-04", true], [5, "2027-01-04", true], [4, "2027-02-01", true]] as const) {
      const starters = all.filter((f) => eggs || !/\begg/i.test(f.name)), days = week(count, start), plan = planWeek({ days, foods: starters });
      const alone = days.map((d) => planDay(d.date, d.slots, starters));
      for (const [sums, list] of [[first, alone], [after, plan.days]] as const) list.forEach((day, i) => {
        const plates = day.plates.map((p) => p.plate);
        sums[0] += plates.length - new Set(plates.map((p) => p.key)).size;
        sums[1] += plates.filter((p) => isDry(p.macros, days[i].slots[0].target)).length;
        sums[2] += plates.filter((p) => p.template !== "snack" && !p.rows.some((r) => r.part === "veg" || r.part === "fruit")).length;
      });
    }
    expect(after[0]).toBe(0);
    expect([after[1] <= first[1], after[2] <= first[2]]).toEqual([true, true]);
  });

  it("keeps the choice of main foods for a meal with no clock time and a list with no vegetable", () => {
    const foods = ["egg-whole-large", "chicken-breast-roasted", "ground-beef-90-10-cooked", "salmon-wild-sockeye-cooked", "white-rice-cooked", "potato-baked-with-skin", "whole-wheat-bread", "olive-oil", "avocado"].map((id) => starterFood(id, "eats"));
    const days = week(5).map(({ date, slots }) => ({ date, slots: slots.map((slot) => ({ ...slot, clock: null })) }));
    const { problem } = weekProblem({ days, foods }), mains = problem.meals.map((m) => new Set(m.options.map((o) => o.main)).size);
    expect(Math.min(...mains)).toBeGreaterThanOrEqual(3);
  });

  it("offers each main food's best plate that fits and best near miss, when it is close to the best of that kind", () => {
    let checked = 0;
    for (const input of [closed("vegan", 3), closed("vegan", 5), closed("open-control", 5)]) {
      const { problem, plates } = weekProblem(input);
      const ranked = input.days.flatMap((d) => rankDay(d.date, d.slots, input.foods, undefined, input.evidence)).filter((r) => r.plates.length);
      plates.forEach((own, i) => {
        const usual = own[problem.meals[i].start];
        if (usual.fits) return;
        for (const fits of [true, false]) {
          const kind = ranked[i].plates.filter((p) => p.fits === fits && !poorer(p, usual, ranked[i].slot.target)), best = Math.max(...kind.map((p) => p.score));
          for (const key of new Set(kind.map((p) => p.anchorKey))) {
            const top = kind.filter((p) => p.anchorKey === key).reduce((a, p) => (p.score > a.score ? p : a));
            if (top.score < best * 0.5) continue;
            expect(own).toContainEqual(top);
            checked += 1;
          }
        }
      });
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("gives the same week for the same input, whatever the order of the foods", () => {
    const input = closed("open-control", 4), foods = input.foods as readonly (typeof PANTRY)[number][];
    const plan = planWeek(input);
    expect(planWeek(input)).toEqual(plan);
    expect(planWeek({ ...input, foods: [...foods].reverse() })).toEqual(plan);
  });

  it("does not count food at home as shopping, and reads its names as the grocery list does", () => {
    const input = closed("open-control", 4), all = PANTRY.map((f) => f.name);
    expect(planWeek({ ...input, atHome: all }).cost.shopping).toBe(0);
    const { problem } = weekProblem({ ...input, atHome: ["Eggs", "Rice, white"] });
    expect(problem.atHome.filter(Boolean)).toHaveLength(2);
    expect(planWeek({ ...input, atHome: ["Eggs", "Rice, white"] }).cost.shopping).toBeLessThanOrEqual(planWeek(input).cost.shopping);
  });

  it("never brings back an avoided food", () => {
    const { avoidNames } = cohortById("avoid-chicken-rice"), avoided = new Set(avoidNames.map(baseFoodName));
    for (const input of [closed("avoid-chicken-rice", 4), wide("avoid-chicken-rice", 4)]) {
      const names = platesOf(planWeek(input)).flatMap((p) => p.rows.map((r) => r.food.name));
      expect(names.length).toBeGreaterThan(0);
      expect(names.filter((n) => avoided.has(baseFoodName(n)))).toEqual([]);
    }
  });

  it("counts a meal that is set, and keeps its main food off the next day", () => {
    const input = closed("open-control", 3), [first, second] = input.days, plain = weekProblem({ ...input, days: [first, second] });
    const options = plain.problem.meals[3].options, main = plain.plates[3][0].anchor!.name;
    expect(options.length).toBeGreaterThan(1);
    const fixed = [{ slot: first.slots[0].id, main, foods: [main] }];
    const { problem } = weekProblem({ ...input, days: [{ ...first, slots: first.slots.slice(1), fixed }, second] });
    const set = problem.meals.filter((m) => m.options.length === 1 && m.options[0].foods.length === 1);
    expect(set).toHaveLength(1);
    const plan = planWeek({ ...input, days: [{ ...first, slots: first.slots.slice(1), fixed }, second] });
    expect(plan.days[0].plates.map((p) => p.slot)).toEqual(first.slots.slice(1).map((s) => s.id));
    expect(familyKey(plan.days[1].plates[0].plate.anchor?.name ?? "")).not.toBe(familyKey(main));
  });

  it("offers only quick plates on a quick day, or the meal that the day has already", () => {
    const input = closed("open-control", 3), quick = QUICK_PLATES;
    const { problem, plates } = weekProblem({ ...input, days: input.days.map((d) => ({ ...d, quick })) });
    plates.forEach((own, i) => own.forEach((plate, k) => {
      if (k !== problem.meals[i].start) expect(quickFit(quick)(plate)).toBe(true);
    }));
  });

  it("answers as the day planner does without foods, slots or evidence", () => {
    const input = closed("open-control", 3), [first] = input.days;
    const alone = { date: first.date, ...planDay(first.date, first.slots, []) };
    expect(alone.shortages).toHaveLength(3);
    expect(planWeek({ days: [first], foods: [] }).days).toEqual([alone]);
    expect(planWeek({ days: [], foods: input.foods }).days).toEqual([]);
    const offline = planWeek({ ...input, evidence: null });
    expect(offline.days.map((d) => [d.plates, d.shortages.length])).toEqual(input.days.map(() => [[], 3]));
  });
});

describe("week search", () => {
  const option = (main: number, foods: number[], loss = 0, fits = true, plate = -1) => ({ main, plate, foods, loss, fits });
  it("counts each goal once", () => {
    // Two days of two meals. Food 0 is fresh, food 1 is at home, food 4 is at home and in no picked plate.
    const problem: WeekProblem = { mains: 2, maxPerMain: 2, fresh: [true, false, false, false, false], atHome: [false, true, false, false, true],
      apart: [[0, 1], [2, 3], [0, 2], [1, 3]], meals: [
        { start: 0, options: [option(0, [2, 0]), option(1, [3, 4], 7)] }, { start: 0, options: [option(1, [3, 1])] },
        { start: 0, options: [option(0, [2])] }, { start: 0, options: [option(0, [2], 5, false)] }] };
    // Main 0 has three meals (one over), and two neighbour pairs share it; foods 0, 2 and 3 are bought and food 0 has one use.
    expect(weekCost(problem, [0, 0, 0, 0])).toEqual({ repeats: 3, misses: 1, shopping: 4, unusedAtHome: 1, loss: 5 });
    expect(weekCost(problem, [1, 0, 0, 0])).toEqual({ repeats: 2, misses: 1, shopping: 2, unusedAtHome: 0, loss: 12 });
    // The very same plate counts once more than the same main food.
    const twice: WeekProblem = { ...problem, meals: problem.meals.map((m, i) => (i % 2 ? { ...m, options: [option(1, [3], 0, true, 5)] } : m)) };
    expect(weekCost(twice, [0, 0, 0, 0]).repeats).toBe(3);
    const w = weekWeights(problem);
    expect([w.unusedAtHome > 12, w.shopping > 2 * w.unusedAtHome, w.misses > 6 * w.shopping, w.repeats > 4 * w.misses]).toEqual([true, true, true, true]);
  });

  it("finds the best possible week in at least 36 of 40 small ones, and never more repeats than it needs", () => {
    const next = rng(11), pick = (n: number) => Math.floor(next() * n);
    let best = 0;
    for (let n = 0; n < 40; n += 1) {
      const meals = Array.from({ length: 6 }, () => ({ start: 0, options: Array.from({ length: 4 }, () =>
        option(pick(4), [...new Set([pick(8), pick(8), pick(8)])], pick(300), next() > 0.2)) }));
      const problem: WeekProblem = { meals, mains: 4, maxPerMain: 2, apart: [[0, 1], [2, 3], [4, 5], [0, 2], [2, 4], [1, 3], [3, 5]],
        fresh: Array.from({ length: 8 }, (_, f) => f % 3 === 0), atHome: Array.from({ length: 8 }, (_, f) => f % 4 === 1) };
      const w = weekWeights(problem);
      let least = Number.POSITIVE_INFINITY;
      for (let code = 0; code < 4 ** 6; code += 1) least = Math.min(least, weekTotal(weekCost(problem, meals.map((_, i) => (code >> (2 * i)) & 3)), w));
      const found = weekCost(problem, searchWeek(problem));
      expect([n, found.repeats]).toEqual([n, Math.floor(least / w.repeats)]);
      if (weekTotal(found, w) === least) best += 1;
    }
    expect(best).toBeGreaterThanOrEqual(36);
  });
});
