import { describe, expect, it } from "vitest";
import { ARTIFACT_DIR } from "@/lib/foods/universe/prior";
import {
  checkAggregateSchema, checkLicences, checkMinEffectiveN, checkNoRespondentRows, checkNoSensitiveAxes,
  readArtifacts, runChecks, type Artifacts,
} from "@/scripts/priors/check-artifact";
import { EXCLUDED_SOURCES, licenceFindings, SOURCES } from "@/scripts/priors/sources";
import { cloneJson, type Rec } from "./_priors_helpers";

type Mut = (a: Artifacts) => void;
const committed = readArtifacts(ARTIFACT_DIR), rows = (a: Artifacts) => a.prior as Rec[];
const man = (a: Artifacts) => a.manifest as Rec, gr = (a: Artifacts) => a.graph as Rec;
const terms = (a: Artifacts) => (man(a).graph as { terms: Rec }).terms;
const edit = (fn: Mut) => { const a = cloneJson(committed); fn(a); return a; };
describe("committed W1b artifacts, H1/H3/H4/H5, and licences", () => {
  it("passes committed checks and catches H3 n_eff < 30", () => {
    expect([committed.prior !== null, committed.manifest !== null, runChecks(committed)]).toEqual([true, true, []]);
    expect(checkMinEffectiveN(edit((a) => { rows(a)[0].n_eff = 29; }), 30)).toHaveLength(1);
  });
  it("H1 rejects respondent rows, unknown keys at any depth, and survey fields", () => {
    for (const [fn, re] of [
      [(a) => { gr(a).respondents = [{ id: 12345, age: 45, foods: ["banana"] }]; }, /graph/],
      [(a) => { ((man(a).nhanes as Rec).mapping as Rec).extra = [{ a: 1 }]; }, /manifest\.nhanes\.mapping/],
      [(a) => { (gr(a).edges as Rec[])[0].people = 3; }, /./], [(a) => { rows(a)[0].notes = "x"; }, /./],
      [(a) => { rows(a).push({ cohort: "93703", food_key: "banana", rate: 0.5, n_eff: 40 }); }, /./],
      [(a) => { rows(a)[0].SEQN = 93703; }, /SEQN/], [(a) => { man(a).note = "joined on DR1IFDCD"; }, /DR1IFDCD/],
    ] as [Mut, RegExp][]) expect(checkNoRespondentRows(edit(fn)).join()).toMatch(re);
  });
  it("H4 rejects extra/invalid fields, missing/wrong ruling, and missing checksums", () => {
    for (const [fn, re] of [
      [(a) => { rows(a)[0].grams = 12; }, /./], [(a) => { rows(a)[0].rate = 1.2; }, /./],
      [(a) => { man(a).ruling = null; }, /approved hash/],
      [(a) => { (man(a).ruling as Rec).sha256 = "0".repeat(64); }, /approved hash/],
      [(a) => { a.prior = null; man(a).prior = null; man(a).ruling = null; }, /NHANES-derived output/],
      [(a) => { (man(a).sources as { files: unknown[] }[])[0].files = [{ path: "x.xpt" }]; }, /sha256/],
    ] as [Mut, RegExp][]) expect(checkAggregateSchema(edit(fn)).join()).toMatch(re);
  });
  it("H5 rejects sensitive axes and acceptance 5 enforces licence allowlist and graph terms", () => {
    for (const fn of [(a) => { rows(a)[0].cohort = "non-hispanic_black"; }, (a) => { man(a).axes = ["RIDRETH3"]; },
      (a) => { gr(a).ethnicity = {}; }] as Mut[]) expect(checkNoSensitiveAxes(edit(fn)).length).toBeGreaterThan(0);
    const src = (licence: string) => ({ id: "x", name: "Some data", url: "https://example.org/data.zip", licence });
    expect([licenceFindings(SOURCES, true), licenceFindings(SOURCES, false).map((f) => f.source)])
      .toEqual([[], ["nhanes-2017-2020", "nhanes-2021-2023"]]);
    for (const e of EXCLUDED_SOURCES) expect(licenceFindings([{ ...src("cc0-1.0"), name: `${e.name} export` }], true)
      .map((f) => f.problem).join()).toMatch(/excluded source/);
    for (const l of ["No commercial use", "CC BY-NC-SA 3.0", "CC0 1.0", "cc-by-sa-4.0", "Apache-2.0", "", "free for research"]) {
      expect(licenceFindings([src(l)], true)).toHaveLength(1);
    }
    for (const l of ["public-domain", "cc0-1.0", "cc-by-4.0"]) expect(licenceFindings([src(l)], false)).toEqual([]);
    for (const [fn, re] of [
      [(a) => { delete terms(a).ctx; }, /graph term ctx names no source/],
      [(a) => { terms(a).ctx = { sources: ["ahn-2011"], licences: ["cc-by-4.0"] }; }, /unlisted source/],
      [(a) => { terms(a).ctx = { sources: ["nhanes-2021-2023"], licences: ["nchs-dua"] }; }, /uses NHANES data/],
      [(a) => { terms(a).ctx = { sources: ["fndds-2021-2023"], licences: ["public-domain"] }; }, /differ from/],
      [(a) => { terms(a).comp = { sources: ["fndds-2021-2023"], licences: ["cc0-1.0"] }; }, /comp is absent/],
      [(a) => { (man(a).sources as Rec[])[0].name = "FooDB compounds"; }, /FooDB/],
    ] as [Mut, RegExp][]) expect(checkLicences(edit(fn)).join()).toMatch(re);
  });
});
