import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { loadPopulationPrior, loadSubstituteGraph, nchsGateOpen } from "@/lib/foods/universe/artifacts";
import { ARTIFACT_DIR, NHANES_RULING_PATH, PRIOR_CAP, PRIOR_FILE, priorCohort, priorScores } from "@/lib/foods/universe/prior";
import { buildGateOpen, buildGateReason } from "@/scripts/priors/artifact-io";
import { priorCheckout, tempDirs, UNIVERSE_PARTS, type Rec } from "./_priors_helpers";

const mkDir = tempDirs("w1b-gate-"), co = (r: boolean, edit?: (m: Rec) => void) => priorCheckout(mkDir, r, edit);
const scoresOf = (p: ReturnType<typeof loadPopulationPrior>, c = "national") => priorScores(p, c, UNIVERSE_PARTS);
describe("the NCHS gate", () => {
  it("loads with ruling present, neutralizes on delete/replace/tamper/bad schema, and keeps graph loading", () => {
    const root = co(true), prior = loadPopulationPrior(root);
    expect([nchsGateOpen(root), buildGateOpen(root), prior.status, priorCohort(prior, "female", 15)])
      .toEqual([true, true, "loaded", "national"]);
    const vals = Object.values(scoresOf(prior, priorCohort(prior, "female", 34)));
    expect([vals.some((v) => v !== 0), Math.max(...vals.map(Math.abs)) <= PRIOR_CAP]).toEqual([true, true]);
    expect([priorScores(prior, "male_70_plus", { ...UNIVERSE_PARTS, "not-a-food": ["veg"] })["not-a-food"],
      priorCohort(prior, null, null), loadSubstituteGraph(co(false)) !== null]).toEqual([0, "national", true]);
    const miss = co(true); rmSync(path.join(miss, NHANES_RULING_PATH));
    const mp = loadPopulationPrior(miss), ms = scoresOf(mp);
    expect([buildGateReason(miss), buildGateOpen(miss), mp, Object.keys(ms).length, Object.values(ms).every((v) => v === 0)])
      .toEqual(["ruling_missing", false, { status: "neutral", reason: "ruling_missing" }, Object.keys(UNIVERSE_PARTS).length, true]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {}), chg = co(true);
    writeFileSync(path.join(chg, NHANES_RULING_PATH), "# NHANES aggregate use\n\nRefused: do not use NHANES.\n");
    const cp = loadPopulationPrior(chg);
    expect([buildGateReason(chg), buildGateOpen(chg), cp, Object.values(scoresOf(cp)).every((v) => v === 0)])
      .toEqual(["ruling_changed", false, { status: "neutral", reason: "ruling_changed" }, true]);
    expect(warn.mock.calls.flat().join(" ")).toMatch(/ruling_changed/);
    warn.mockRestore();
    for (const [edit, reason] of [
      [(m: Rec) => { (m.ruling as Rec).sha256 = "0".repeat(64); }, "manifest_unnamed"],
      [(m: Rec) => { (m.ruling as Rec).path = "docs/decisions/other.md"; }, "manifest_invalid"],
      [(m: Rec) => { m.respondents = [{ id: 1 }]; }, "manifest_invalid"],
    ] as const) {
      const bad = co(true, edit);
      if (reason === "manifest_unnamed") expect(nchsGateOpen(bad)).toBe(false);
      expect(loadPopulationPrior(bad)).toEqual({ status: "neutral", reason });
    }
    const schema = co(true), row = { cohort: "national", food_key: "x", rate: 0.2, n_eff: 12 };
    writeFileSync(path.join(schema, ARTIFACT_DIR, PRIOR_FILE), JSON.stringify([row]));
    expect(loadPopulationPrior(schema)).toEqual({ status: "neutral", reason: "artifact_invalid" });
  });
});
