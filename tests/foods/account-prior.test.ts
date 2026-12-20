import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { loadAccountPrior, loadPopulationPrior } from "@/lib/foods/universe/artifacts";
import { accountPrior, ageOn, NATIONAL_COHORT, NHANES_RULING_PATH, priorScores, type PopulationPrior } from "@/lib/foods/universe/prior";
import { priorCheckout, tempDirs, UNIVERSE_PARTS } from "./_priors_helpers";

const DATE = "2026-10-06", mkDir = tempDirs("w5-prior-"), co = (r: boolean) => priorCheckout(mkDir, r);
const allZero = (p: PopulationPrior, c: string) => Object.values(priorScores(p, c, UNIVERSE_PARTS)).every((v) => v === 0);
describe("accountPrior (D2) and ageOn", () => {
  it("grants US prior only to US accounts under an open gate, handles cohorts/country edge cases, and computes ageOn", () => {
    const loaded = loadPopulationPrior(co(true)), us = accountPrior(loaded, { countryCode: "US", sex: "female", birthYear: 1990 }, DATE);
    expect([loaded.status, allZero(loaded, NATIONAL_COHORT), us.prior === loaded, us.cohort, allZero(us.prior, us.cohort)])
      .toEqual(["loaded", false, true, NATIONAL_COHORT, false]);
    for (const countryCode of [undefined, null]) {
      const r = accountPrior(loaded, { countryCode, sex: "female", birthYear: 1990 }, DATE);
      expect([r.prior, r.cohort, allZero(r.prior, r.cohort)])
        .toEqual([{ status: "neutral", reason: "country_unset" }, NATIONAL_COHORT, true]);
    }
    for (const countryCode of ["CA", "GB", "MX", "us", "USA", " US", "UM"]) {
      const r = accountPrior(loaded, { countryCode, sex: "male", birthYear: 1980 }, DATE);
      expect([r.prior, allZero(r.prior, NATIONAL_COHORT)], countryCode).toEqual([{ status: "neutral", reason: "country_not_us" }, true]);
    }
    const table: PopulationPrior = { status: "loaded",
      byCohort: new Map([["national", new Map([["a", 0.2]])], ["female_30_39", new Map([["a", 0.4]])]]) };
    for (const [sex, birthYear, exp] of [["female", 1990, "female_30_39"], ["female", 1997, "national"],
      [null, 1990, "national"], ["female", null, "national"], ["female", 2012, "national"]] as const) {
      expect(accountPrior(table, { countryCode: "US", sex, birthYear }, DATE).cohort).toBe(exp);
    }
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {}), root = co(true);
    writeFileSync(path.join(root, NHANES_RULING_PATH), `${readFileSync(NHANES_RULING_PATH, "utf8")}\nRefused.\n`);
    const chg = loadAccountPrior({ countryCode: "US", sex: "male", birthYear: 1985 }, DATE, root);
    expect([chg.prior, allZero(chg.prior, chg.cohort)]).toEqual([{ status: "neutral", reason: "ruling_changed" }, true]);
    expect(loadAccountPrior({ countryCode: "US" }, DATE, co(false)).prior).toEqual({ status: "neutral", reason: "ruling_missing" });
    warn.mockRestore();
    expect(loadAccountPrior({ countryCode: "US", sex: "female", birthYear: 1990 }, DATE, co(true)).prior.status).toBe("loaded");
    const empty = mkDir();
    expect([loadAccountPrior({ countryCode: "FR" }, DATE, empty).prior, loadAccountPrior({ countryCode: null }, DATE, empty).prior])
      .toEqual([{ status: "neutral", reason: "country_not_us" }, { status: "neutral", reason: "country_unset" }]);
    for (const [y, d, exp] of [[1990, DATE, 36], [null, DATE, null], [1990.5, DATE, null],
      [1990, "06/10/2026", null], [2030, DATE, null]] as const) expect(ageOn(y, d)).toBe(exp);
  });
});
