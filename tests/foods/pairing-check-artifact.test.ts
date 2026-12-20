import { describe, expect, it } from "vitest";
import { PASSING_EVIDENCE } from "@/tests/helpers/pairing-evidence";
import {
  checkAggregateSchema, checkLicences, checkMinEffectiveN, checkNoRespondentRows, checkNoSensitiveAxes,
  readPairingArtifacts, runPairingChecks, type PairingArtifacts,
} from "@/scripts/pairing/check-pairing";
import { CO_TABLE } from "./_pairing_helpers";
import { cloneJson, type Rec } from "./_priors_helpers";

type Mut = (a: PairingArtifacts) => void;
const committed = readPairingArtifacts(), co = (a: PairingArtifacts) => a.co as Rec[];
const rows = (a: PairingArtifacts) => (a.table as { rows: Rec[] }).rows, man = (a: PairingArtifacts) => a.manifest as Rec;
const withCo = (): PairingArtifacts => {
  const a = cloneJson(committed); (a.manifest as Rec).activation = { co: PASSING_EVIDENCE };
  return { ...a, table: cloneJson(CO_TABLE) };
};
const edit = (fn: Mut, base = () => cloneJson(committed)) => { const a = base(); fn(a); return a; };
describe("W1c pairing artifact checks (H1-H5 and licences)", () => {
  it("passes committed/co-table checks with pair rates only and enforces H3 n_eff >= 30", () => {
    expect([co(committed).length > 100, runPairingChecks(committed), runPairingChecks(withCo())]).toEqual([true, [], []]);
    for (const r of co(committed)) expect(Object.keys(r).sort()).toEqual(["anchor", "base_rate", "n_eff", "rate", "side", "template"]);
    const low = edit((a) => { co(a)[0].n_eff = 29; });
    expect([checkMinEffectiveN(low).length, checkAggregateSchema(low).length > 0]).toEqual([1, true]);
  });
  it("enforces H1, H4, H5, and source licence checks", () => {
    for (const [fn, re] of [
      [(a) => { (a.table as Rec).respondents = [{ id: 93703, foods: ["rice"] }]; }, /table/],
      [(a) => { co(a)[0].occasion_time = 43200; }, /./],
      [(a) => { (man(a).nhanes as Rec).extra = { a: 1 }; }, /manifest\.nhanes/],
      [(a) => { co(a)[0].anchor = "SEQN"; }, /SEQN/],
      [(a) => { (man(a).nhanes as Rec).occasions = "grouped by DR1_030Z"; }, /DR1_030Z/],
    ] as [Mut, RegExp][]) expect(checkNoRespondentRows(edit(fn)).join()).toMatch(re);
    const base = () => cloneJson(committed);
    for (const [b, fn, re] of [
      [base, (a) => { man(a).ruling = null; }, /approved hash/],
      [base, (a) => { (man(a).ruling as Rec).sha256 = "0".repeat(64); }, /approved hash/],
      [withCo, (a) => { a.co = co(a).slice(1); }, /no matching co-consumption row/],
      [withCo, (a) => { rows(a)[0].pair = 1; }, /formula/],
      [base, (a) => { co(a)[0].grams = 120; }, /./],
    ] as [() => PairingArtifacts, Mut, RegExp][]) expect(checkAggregateSchema(edit(fn, b)).join()).toMatch(re);
    for (const fn of [(a) => { co(a)[0].race = "x"; },
      (a) => { (man(a).nhanes as Rec).population = "Non-Hispanic adults"; },
      (a) => { co(a)[0].anchor = "RIDRETH3"; }] as Mut[]) expect(checkNoSensitiveAxes(edit(fn)).length).toBeGreaterThan(0);
    for (const [src, re] of [[{ id: "flavordb", name: "FlavorDB", url: "https://x.test", licence: "cc-by-4.0" }, /FlavorDB/],
      [{ id: "ahn-2011", name: "Ahn flavor network", url: "https://x.test", licence: "cc-by-nc-sa-3.0" }, /not cleared/]] as const) {
      expect(checkLicences(edit((a) => { (man(a).sources as Rec[]).push(src); })).join()).toMatch(re);
    }
  });
});
