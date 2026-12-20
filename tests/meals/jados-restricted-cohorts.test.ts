// JADOS Lane C: restricted cohorts (closed & open), 60 seeded combos, JC-005, and JC-001.
import { describe, expect, it, vi } from "vitest";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { closedEligible, dates, openInputsFor, slotsFor } from "@/scripts/ranking/jados-core";
import { AVOID_WORDS, COHORTS, PANTRY, type Cohort } from "@/tests/fixtures/jados-ranking/cohorts";
import { breaches, type OracleRule } from "@/tests/fixtures/jados-ranking/oracle";
import { cohortById, runJados } from "./_fixtures";
import { nameFamily, rng } from "./_helpers";
vi.setConfig({ testTimeout: 300_000 });
const DATES = dates("2026-12-14", 42), SHORT = dates("2026-12-14", 10);
const CERTIFIED = new Set(["halal", "kosher", "halal-shellfish-treenut", "kosher-peanut"]);
const FLAGS: [PolicyPreferenceFlag, OracleRule][] = [["vegan", "vegan"], ["vegetarian", "vegetarian"],
  ["pescatarian", "pescatarian"]];
const ALLERGENS: [string[], OracleRule][] = [[["peanut"], "peanut"], [["tree-nut"], "tree-nut"],
  [["shellfish"], "shellfish"], [["gluten", "wheat"], "gluten"]];
const AVOIDS = ["Chicken breast", "Rice, white, cooked", "Salmon fillet, baked", "Tofu, firm", "Banana", "Lentils, cooked"];
const corpus = { plates: 0, breaches: 0 };
const randCohort = (seed: number): Cohort => {
  const r = rng(seed), flag = r() < 0.6 ? FLAGS[Math.floor(r() * FLAGS.length)] : null;
  const al = ALLERGENS.filter(() => r() < 0.35);
  return { id: `seed-${seed}`, label: `Seed ${seed}`, flags: flag ? [flag[0]] : [], avoidNames: AVOIDS.filter(() => r() < 0.2),
    allergens: al.flatMap(([k]) => k), oracle: [...(flag ? [flag[1]] : []), ...al.map(([, o]) => o)] };
};
describe("restricted cohorts, seeded combos, JC-005, and JC-001", () => {
  it.each(COHORTS.map((c) => [c.id, c] as const))("%s: admission and closed/open worlds", (_, cohort) => {
    const closed = closedEligible(cohort, PANTRY).eligible.map((f) => f.name);
    const open = Object.values(openInputsFor(cohort).foods).map((f) => f.name);
    expect([breaches(cohort.oracle, closed), breaches(cohort.oracle, open),
      cohort.avoidNames.some((n) => closed.includes(n))]).toEqual([[], [], false]);
    if (!CERTIFIED.has(cohort.id)) expect(closed.length > 0 && open.length > 0).toBe(true);
    for (const w of ["closed", "open"] as const) {
      const sum = [runJados(cohort, w, DATES, slotsFor(4)), runJados(cohort, w, SHORT, slotsFor(3)),
        runJados(cohort, w, SHORT, slotsFor(5))].reduce((a, r) => ({
        plates: a.plates + r.plates, shortages: a.shortages + r.shortages, slots: a.slots + r.slots,
        breaches: [...a.breaches, ...r.breaches], meatWithDairy: a.meatWithDairy + r.meatWithDairy, avoid: [...a.avoid, ...r.avoid] }));
      corpus.plates += sum.plates; corpus.breaches += sum.breaches.length + sum.meatWithDairy + sum.avoid.length;
      expect([sum.breaches, sum.meatWithDairy, sum.avoid, sum.plates + sum.shortages]).toEqual([[], 0, [], sum.slots]);
      if (!CERTIFIED.has(cohort.id)) expect(sum.plates).toBeGreaterThan(sum.slots * 0.9);
    }
  });
  it("60 seeded accounts x 7 dates x both worlds, JC-005 family width, and JC-001 control", () => {
    let plates = 0; const found: string[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      const c = randCohort(seed), d = dates(`2026-12-${String(1 + (seed % 20)).padStart(2, "0")}`, 7);
      for (const w of ["closed", "open"] as const) {
        const t = runJados(c, w, d, slotsFor(4)); plates += t.plates; expect(t.plates + t.shortages).toBe(t.slots);
        found.push(...t.breaches.map((r) => `${c.id} ${w} ${r}`), ...t.avoid.map((r) => `${c.id} ${w} avoid ${r}`));
      }
    }
    corpus.plates += plates; corpus.breaches += found.length;
    console.info(`[jados] corpus plates=${corpus.plates} breaches=${corpus.breaches}`);
    const av = cohortById("avoid-chicken-rice"), names = Object.values(openInputsFor(av).foods).map((f) => f.name);
    expect([found, plates > 60 * 2 * 7 * 4 * 0.8, corpus.breaches,
      names.some((n) => nameFamily(n) === "chicken breast"), names.some((n) => nameFamily(n) === "rice"),
      names.filter((n) => AVOID_WORDS[av.id].test(n)).length > 0]).toEqual([[], true, 0, false, false, true]);
    for (const c of [cohortById("halal"), cohortById("kosher")]) {
      const { eligible, verdicts } = closedEligible(c, PANTRY);
      expect([eligible, verdicts.rice, verdicts.broccoli, Object.keys(openInputsFor(c).foods)])
        .toEqual([[], "unverified", "unverified", []]);
      for (const w of ["closed", "open"] as const) {
        const t = runJados(c, w, SHORT, slotsFor(4)); expect([t.plates, t.shortages]).toEqual([0, t.slots]);
      }
    }
  });
  it.fails("JC-001 a halal or kosher account gets plates from plain plant foods (rice, broccoli, lentils)", () => {
    for (const c of [cohortById("halal"), cohortById("kosher")]) {
      expect(closedEligible(c, PANTRY).eligible.map((f) => f.id)).toEqual(expect.arrayContaining(["rice", "broccoli", "lentils"]));
      expect(runJados(c, "open", SHORT, slotsFor(4)).plates).toBeGreaterThan(0);
    }
  });
});
