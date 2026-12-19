import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CUISINES } from "@/lib/foods/universe/vocabulary";
import { calibrate, crossFitted, fitPlatt, GATE, scores } from "@/scripts/pairing/calibrate";
import {
  HOLDOUT_CSV, HOLDOUT_HEADER, holdoutShortfall, holdoutTemplate, MIN_LABELLED, parseHoldout, type HoldoutLoad,
} from "@/scripts/pairing/holdout";
import { holdoutCandidates } from "@/scripts/pairing/pairs";
import { prng } from "@/scripts/priors/metrics";
import { PAIRS } from "./_pairing_helpers";
const cands = holdoutCandidates(PAIRS), tpl = holdoutTemplate(cands);
const filled = (label: (i: number) => string, who = "DW") => {
  const [h, ...lines] = tpl.trimEnd().split("\n");
  return [h, ...lines.map((l, i) => l.replace(/,,,$/, `,${label(i)},${who},`))].join("\n");
};
describe("pairing holdout and calibration harness", () => {
  it("builds a blinded 36/cuisine template matching the empty CSV and accepts human labels only", () => {
    expect(cands.length).toBeGreaterThanOrEqual(MIN_LABELLED);
    for (const c of CUISINES) expect(cands.filter((p) => p.cuisine === c)).toHaveLength(36);
    expect([new Set(cands.map((p) => p.id)).size, tpl.split("\n")[0]]).toEqual([cands.length, HOLDOUT_HEADER.join(",")]);
    expect(tpl).not.toMatch(/0\.\d{2}/);
    const committed = readFileSync(HOLDOUT_CSV, "utf8"), load = parseHoldout(committed, cands);
    expect([committed, load.issues, load.labels, calibrate(load, new Map()).status]).toEqual([tpl, [], [], "frozen"]);
    for (const who of ["Jev", "jev-latest", "TypeSafe", "GPT-6", "claude", "Gemini", "model", "AI", "auto"]) {
      const bad = parseHoldout(filled(() => "yes", who), cands);
      expect([bad.labels, bad.issues.join()], who).toEqual([[], expect.stringMatching(/names a model/)]);
    }
    for (const [csv, re] of [[filled(() => "yes").replace("Butter", "Margarine"), /edited/],
      [filled(() => "yes").replace("labeller", "jev_p"), /header/], [filled(() => "maybe"), /yes, no or unsure/],
      [filled(() => "yes", ""), /initials/]] as const) expect(parseHoldout(csv, cands).issues.join()).toMatch(re);
    const mix = parseHoldout(filled((i) => (i % 3 === 0 ? "unsure" : i % 2 ? "yes" : "no")), cands);
    expect([mix.unsure, mix.labels.length, holdoutShortfall(mix).join()]).toEqual([144, 288, expect.stringMatching(/at least 400/)]);
  });
  it("scores Brier/ECE, fits Platt, passes informative signals, fails noise, freezes partial, and cross-fits", () => {
    const humans = (seed: number) => { const r = prng(seed); return cands.map(() => (r() < 0.55 ? 1 : 0)); };
    const s = scores([0.9, 0.9, 0.1, 0.1], [1, 0, 0, 0]);
    expect([s.brier, s.ece, s.curve.map((b) => b.observed)])
      .toEqual([expect.closeTo((0.01 + 0.81 + 0.01 + 0.01) / 4, 10), expect.closeTo(0.5 * 0.4 + 0.5 * 0.1, 10), [0, 0.5]]);
    const r = prng(3), raw: number[] = [], labels: number[] = [];
    for (let i = 0; i < 4000; i += 1) {
      const t = r(); labels.push(r() < t ? 1 : 0); raw.push(1 / (1 + Math.exp(-(2 * Math.log(t / (1 - t)) + 1))));
    }
    const p = fitPlatt(raw, labels);
    expect([p.a, p.b]).toEqual([expect.closeTo(0.5, 1), expect.closeTo(-0.5, 1)]);
    const y1 = humans(11), r1 = prng(12), l1 = parseHoldout(filled((i) => (y1[i] ? "yes" : "no")), cands);
    const sig = new Map(cands.map((pair, i) => [pair.id, 0.5 + (2 * y1[i] - 1) * 0.12 + (r1() - 0.5) * 0.1]));
    const res = calibrate(l1, sig);
    expect([holdoutShortfall(l1), res.status, res.perCuisine.length]).toEqual([[], "pass", 12]);
    expect(res.calibrated!.brier).toBeLessThanOrEqual(GATE.brier);
    expect(res.calibrated!.ece).toBeLessThanOrEqual(GATE.ece);
    expect(res.raw!.brier - res.calibrated!.brier).toBeGreaterThanOrEqual(GATE.gain);
    expect(res.raw!.curve.length).toBeGreaterThan(1);
    const y2 = humans(21), r2 = prng(22), l2 = parseHoldout(filled((i) => (y2[i] ? "yes" : "no")), cands);
    const noise = new Map(cands.map((pair) => [pair.id, r2()]));
    expect([calibrate(l2, noise).status, calibrate(l2, new Map([...noise].slice(0, 300))).status]).toEqual(["fail", "frozen"]);
    expect(crossFitted(cands.slice(0, 50).map((pair, i) => ({ id: pair.id, p: i % 2 ? 0.8 : 0.3, y: i % 2 })))).toHaveLength(50);
    const empty: HoldoutLoad = { labels: [], unsure: 0, blank: 432, issues: [] };
    expect(calibrate(empty, new Map()).reasons.join()).toMatch(/at least 400/);
  });
});
