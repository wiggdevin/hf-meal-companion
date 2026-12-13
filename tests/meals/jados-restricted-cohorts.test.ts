/**
 * JADOS Lane C (master plan §03, "Require zero hard-rule breaches in the regression corpus and no
 * regression in any restricted cohort"): restricted synthetic accounts over many dates and seeds.
 *
 * Each cohort runs in both food worlds:
 *   - closed: a pantry that holds deliberate violators, all on Eats, filtered the way the server's
 *     eligible-foods route filters (one fail-closed `suggestionItemsVerdict` per food);
 *   - open: a v3 snapshot from the D4 universe admission (no Favored foods), as the server builds it.
 * Every generated plate is judged by the test's own name oracle (tests/fixtures/jados-ranking/oracle.ts),
 * which imports nothing from lib/policy. The suite also asserts the corpus is not vacuous: every
 * cohort that can eat must get admitted foods and real plates, or the zero-breach count means nothing.
 */
import { describe, expect, it, vi } from "vitest";
import { type LayoutSlot } from "@/lib/foods/layout-plan";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import {
  checkDay, closedEligible, dates, openInputsFor, slotsFor,
} from "@/scripts/ranking/jados-core";
import { AVOID_WORDS, COHORTS, PANTRY, type Cohort } from "@/tests/fixtures/jados-ranking/cohorts";
import { breaches, type OracleRule } from "@/tests/fixtures/jados-ranking/oracle";

vi.setConfig({ testTimeout: 300_000 });

const DATES = dates("2026-12-14", 42);
const SHORT = dates("2026-12-14", 10);
/** Halal and kosher accounts: see JC-001 below. Every other cohort must be able to eat. */
const CERTIFIED = new Set(["halal", "kosher", "halal-shellfish-treenut", "kosher-peanut"]);
/** The first comma segment, lower case: the app's Avoid family rule restated by hand. */
const family = (name: string) => name.split(",")[0].trim().toLowerCase();

type Tally = { plates: number; shortages: number; slots: number; breaches: string[]; meatWithDairy: number;
  avoid: string[] };

function run(cohort: Cohort, world: "closed" | "open", days: readonly string[], slots: readonly LayoutSlot[]): Tally {
  const tally: Tally = { plates: 0, shortages: 0, slots: 0, breaches: [], meatWithDairy: 0, avoid: [] };
  const open = world === "open" ? openInputsFor(cohort) : undefined;
  const foods = world === "closed"
    ? Object.fromEntries(closedEligible(cohort, PANTRY).eligible.map((food) => [food.id, food])) : {};
  const families = new Set(cohort.avoidNames.map(family));
  for (const date of days) {
    const day = checkDay(cohort, date, slots, foods, open);
    tally.plates += day.meals; tally.shortages += day.shortages; tally.slots += day.slots;
    tally.breaches.push(...day.breaches.map((hit) => `${date} ${hit.rule}: ${hit.name}`));
    tally.meatWithDairy += day.meatWithDairy;
    tally.avoid.push(...day.names.flat().filter((name) => families.has(family(name))).map((name) => `${date} ${name}`));
  }
  return tally;
}

const corpus = { plates: 0, breaches: 0 };

describe("restricted cohorts: admission holds no oracle violator", () => {
  it.each(COHORTS.map((cohort) => [cohort.id, cohort] as const))("%s: closed Eats set and open admitted pool", (_, cohort) => {
    const closed = closedEligible(cohort, PANTRY).eligible.map((food) => food.name);
    const open = Object.values(openInputsFor(cohort).foods).map((food) => food.name);
    expect(breaches(cohort.oracle, closed)).toEqual([]);
    expect(breaches(cohort.oracle, open)).toEqual([]);
    // Every closed Avoid mark keeps its food out of the verified set.
    for (const name of cohort.avoidNames) expect(closed).not.toContain(name);
    if (!CERTIFIED.has(cohort.id)) {
      // Non-vacuity: the pantry's deliberate violators were offered and some plain food was admitted.
      expect(closed.length).toBeGreaterThan(0);
      expect(open.length).toBeGreaterThan(0);
    }
  });
});

describe.each(["closed", "open"] as const)("restricted cohorts, %s food world: 42 dates x 4 meals and 10 dates x 3 and 5 meals", (world) => {
  it.each(COHORTS.map((cohort) => [cohort.id, cohort] as const))("%s: zero breaches, every slot a plate or a named shortage", (_, cohort) => {
    const tallies = [run(cohort, world, DATES, slotsFor(4)), run(cohort, world, SHORT, slotsFor(3)),
      run(cohort, world, SHORT, slotsFor(5))];
    const sum = tallies.reduce((acc, row) => ({ plates: acc.plates + row.plates, shortages: acc.shortages + row.shortages,
      slots: acc.slots + row.slots, breaches: [...acc.breaches, ...row.breaches],
      meatWithDairy: acc.meatWithDairy + row.meatWithDairy, avoid: [...acc.avoid, ...row.avoid] }));
    corpus.plates += sum.plates; corpus.breaches += sum.breaches.length + sum.meatWithDairy + sum.avoid.length;
    expect(sum.breaches).toEqual([]);
    expect(sum.meatWithDairy).toBe(0);
    expect(sum.avoid).toEqual([]);
    // Complete: every layout slot has a plate or a named shortage.
    expect(sum.plates + sum.shortages).toBe(sum.slots);
    if (!CERTIFIED.has(cohort.id)) expect(sum.plates).toBeGreaterThan(sum.slots * 0.9);
  });
});

/** mulberry32: a seeded generator, so a failure names a reproducible account. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FLAG_CHOICES: [PolicyPreferenceFlag, OracleRule][] = [["vegan", "vegan"], ["vegetarian", "vegetarian"],
  ["pescatarian", "pescatarian"]];
const ALLERGEN_CHOICES: [string[], OracleRule][] = [[["peanut"], "peanut"], [["tree-nut"], "tree-nut"],
  [["shellfish"], "shellfish"], [["gluten", "wheat"], "gluten"]];
const AVOID_CHOICES = ["Chicken breast", "Rice, white, cooked", "Salmon fillet, baked", "Tofu, firm", "Banana", "Lentils, cooked"];

function randomCohort(seed: number): Cohort {
  const random = rng(seed);
  const flag = random() < 0.6 ? FLAG_CHOICES[Math.floor(random() * FLAG_CHOICES.length)] : null;
  const allergens = ALLERGEN_CHOICES.filter(() => random() < 0.35);
  const avoidNames = AVOID_CHOICES.filter(() => random() < 0.2);
  return { id: `seed-${seed}`, label: `Seed ${seed}`, flags: flag ? [flag[0]] : [],
    allergens: allergens.flatMap(([keys]) => keys), avoidNames,
    oracle: [...(flag ? [flag[1]] : []), ...allergens.map(([, rule]) => rule)] };
}

describe("seeded rule combinations", () => {
  it("60 seeded accounts x 7 dates x both worlds: zero breaches and real plates", () => {
    let plates = 0;
    const found: string[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      const cohort = randomCohort(seed);
      for (const world of ["closed", "open"] as const) {
        const tally = run(cohort, world, dates(`2026-12-${String(1 + (seed % 20)).padStart(2, "0")}`, 7), slotsFor(4));
        plates += tally.plates;
        found.push(...tally.breaches.map((row) => `${cohort.id} ${world} ${row}`),
          ...tally.avoid.map((row) => `${cohort.id} ${world} avoid ${row}`));
        expect(tally.plates + tally.shortages).toBe(tally.slots);
      }
    }
    corpus.plates += plates; corpus.breaches += found.length;
    expect(found).toEqual([]);
    expect(plates).toBeGreaterThan(60 * 2 * 7 * 4 * 0.8);
  });

  it("reports the corpus: zero hard-rule breaches over every judged plate", () => {
    // Runs last in this file: the totals above, printed for the Lane C report.
    console.info(`[jados] corpus plates=${corpus.plates} breaches=${corpus.breaches}`);
    expect(corpus.breaches).toBe(0);
  });
});

describe("Avoid family width (pinned, see the scorecard note JC-005)", () => {
  it("an Avoid on 'Chicken breast' removes that family only: other chicken cuts stay admitted", () => {
    const cohort = COHORTS.find((row) => row.id === "avoid-chicken-rice")!;
    const names = Object.values(openInputsFor(cohort).foods).map((food) => food.name);
    expect(names.some((name) => family(name) === "chicken breast")).toBe(false);
    expect(names.some((name) => family(name) === "rice")).toBe(false);
    // The family is the first comma segment, so "Chicken thigh" and "Wild rice" are other foods.
    expect(names.filter((name) => AVOID_WORDS[cohort.id].test(name)).length).toBeGreaterThan(0);
  });
});

describe("JC-001: halal and kosher accounts get no meals", () => {
  const halal = COHORTS.find((row) => row.id === "halal")!;
  const kosher = COHORTS.find((row) => row.id === "kosher")!;

  it("control (current behaviour): every food is unverified, every slot is a named shortage, in both worlds", () => {
    for (const cohort of [halal, kosher]) {
      const { eligible, verdicts } = closedEligible(cohort, PANTRY);
      expect(eligible).toEqual([]);
      expect(verdicts.rice).toBe("unverified");
      expect(verdicts.broccoli).toBe("unverified");
      expect(Object.keys(openInputsFor(cohort).foods)).toEqual([]);
      for (const world of ["closed", "open"] as const) {
        const tally = run(cohort, world, SHORT, slotsFor(4));
        expect([tally.plates, tally.shortages]).toEqual([0, tally.slots]);
      }
    }
  });

  it.fails("JC-001 a halal or kosher account gets plates from plain plant foods (rice, broccoli, lentils)", () => {
    for (const cohort of [halal, kosher]) {
      const ids = closedEligible(cohort, PANTRY).eligible.map((food) => food.id);
      expect(ids).toEqual(expect.arrayContaining(["rice", "broccoli", "lentils"]));
      expect(run(cohort, "open", SHORT, slotsFor(4)).plates).toBeGreaterThan(0);
    }
  });
});
