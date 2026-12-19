import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { OCCASION_RUBRIC_VERSION } from "@/lib/foods/facet-vocabulary";
import { OCCASION_CALIBRATION } from "@/lib/foods/occasion-calibration.data";
import {
  ACCEPTANCE, CALIBRATION_CUISINES, calibrationVerdict, MEAL_OCCASIONS, occasionFacetGate,
  type CalibrationCuisine, type CuisineScore, type StoredOccasionCalibration,
} from "@/lib/foods/occasion-gate";
import {
  balancedAccuracy, calibrationSource, evaluate, facetScoresFor, holdoutReviewed, judgePlate, observations, parseHoldout,
  perCuisine, promoted, selectThreshold, selectThresholds, storedCalibration,
  type Answers, type Holdout, type Observation, type PlateGenerator,
} from "@/scripts/eval/facets-occasion/metrics";
import { pantryEvidence, pantryFood, rankPlatesGenerator } from "@/scripts/eval/facets-occasion/plates";

const ROOT = resolve(import.meta.dirname, "../.."), SEED = resolve(ROOT, "scripts/eval/facets-occasion.holdout.json");
const META = { model: "jev-test", measuredAt: "2026-10-05T00:00:00.000Z" };
const obs = (truth: boolean, p: number, extra: Partial<Observation> = {}): Observation =>
  ({ id: `x${p}`, cuisine: "south-asian", dish: false, occasion: "breakfast", truth, p, ...extra });
const PL = [{ breakfast: true, lunch: false, dinner: false, snack: true }, { breakfast: true, lunch: true, dinner: true, snack: false },
  { breakfast: false, lunch: true, dinner: true, snack: false }, { breakfast: false, lunch: false, dinner: true, snack: true }] as const;
const synth = (): Holdout => ({ status: "reviewed", reviewedBy: "owner", reviewedAt: "2026-10-05",
  items: CALIBRATION_CUISINES.flatMap((c) => [0, 1, 2, 3].map((i) => ({ id: `${c}-${i}`, cuisine: c,
    kind: (i < 2 ? "dish" : "food") as "dish" | "food", food: { name: `Food ${c} ${i}` },
    labels: { breakfast: i % 2 === 0, lunch: i !== 0, dinner: i > 1, snack: i === 3 } }))),
  pantry: CALIBRATION_CUISINES.flatMap((c) => [0, 1, 2, 3].map((i) => ({ id: `${c}-p${i}`, cuisine: c, role: "protein" as const,
    per100g: { protein: 10, carbs: 5, fat: 5 }, food: { name: `Pantry ${c} ${i}` }, labels: { ...PL[i] } }))) });
const gen: PlateGenerator = (pantry, o, f) => {
  const r = [...pantry].sort((a, b) => (f[b.id]?.[o] ?? 0.5) - (f[a.id]?.[o] ?? 0.5) || (a.id < b.id ? -1 : 1));
  return [{ occasion: o, foodIds: r.slice(0, 2).map((i) => i.id) }, { occasion: o, foodIds: [r[0].id] }];
};
const ansFor = (h: Holdout, wrong: (i: { id: string }) => boolean = () => false): Answers =>
  Object.fromEntries([...h.items, ...h.pantry].map((it) => [it.id,
    Object.fromEntries(MEAL_OCCASIONS.map((o) => [o, (it.labels[o] === true) !== wrong(it) ? 0.8 : 0.2]))]));
const scores = (v: Partial<CuisineScore>) => Object.fromEntries(CALIBRATION_CUISINES.map((c) =>
  [c, { accuracy: 0.9, plausibility: 0.9, dishAccuracy: 0.9, pairs: 40, plates: 16, ...v }])) as Record<CalibrationCuisine, CuisineScore>;
const stored = (over: Partial<StoredOccasionCalibration> = {}): StoredOccasionCalibration => ({
  rubricVersion: OCCASION_RUBRIC_VERSION, model: "jev-test", measuredAt: META.measuredAt, holdoutSha256: "a".repeat(64),
  holdoutReviewed: true, thresholds: { breakfast: 0.6, lunch: 0.5, dinner: 0.4, snack: 0.55 }, perCuisine: scores({}), ...over });
const scoreRun = (h: Holdout, a: Answers, loco = false) => {
  const rows = observations(h, a); return perCuisine(h, rows, a, selectThresholds(rows), loco, gen);
};
describe("occasion calibration (Acceptance 9)", () => {
  it("selects balanced-accuracy thresholds, excludes p=0.5, picks midpoints, weights rare classes, respects floors", () => {
    expect(balancedAccuracy([obs(true, 0.95), obs(true, 0.7), obs(false, 0.2), obs(false, 0.1), obs(false, 0.9)], 0.8))
      .toBeCloseTo((0.5 + 2 / 3) / 2, 10);
    expect([balancedAccuracy([obs(true, 0.9)], 0.8), balancedAccuracy([], 0.8), promoted(0.5, 0.3),
      balancedAccuracy([obs(true, 0.5)], 0.3)]).toEqual([1, 0, false, 0]);
    expect([selectThreshold([obs(true, 0.97), obs(true, 0.85), obs(false, 0.7), obs(false, 0.05)]),
      selectThreshold([obs(true, 0.84), obs(false, 0.7)]),
      selectThreshold([obs(true, 0.8), ...Array.from({ length: 9 }, (_, i) => obs(false, 0.75, { id: `n${i}` }))])])
      .toEqual([0.78, 0.78, 0.78]);
    const t = selectThresholds([obs(true, 0.9, { occasion: "breakfast" }), obs(false, 0.75, { occasion: "breakfast" }),
      obs(true, 0.7, { occasion: "dinner" }), obs(false, 0.1, { occasion: "dinner" })]);
    expect([t.breakfast, t.dinner]).toEqual([0.83, 0.68]);
  });
  it("judges plates, maps confident answers, validates observations, scores per cuisine and LOCO", () => {
    const labels = new Map([["a", { breakfast: true, lunch: false, dinner: null, snack: true }],
      ["b", { breakfast: null, lunch: true, dinner: true, snack: false }]] as const);
    expect([judgePlate({ occasion: "breakfast", foodIds: ["a", "b"] }, labels), judgePlate({ occasion: "lunch", foodIds: ["a", "b"] },
      labels), judgePlate({ occasion: "dinner", foodIds: ["a", "b"] }, labels), judgePlate({ occasion: "snack", foodIds: [] }, labels)])
      .toEqual([true, false, true, false]);
    expect(() => judgePlate({ occasion: "snack", foodIds: ["zz"] }, labels)).toThrow(/unknown food/);
    const pantry = synth().pantry.slice(0, 2);
    const f = facetScoresFor(pantry, { [pantry[0].id]: { breakfast: 0.9, lunch: 0.5, dinner: 0.66, snack: 0.2 } },
      { breakfast: 0.7, lunch: 0.4, dinner: 0.4, snack: 0.4 });
    expect([Object.keys(f), Object.keys(f[pantry[0].id]).sort()]).toEqual([[pantry[0].id], ["breakfast", "dinner"]]);
    const h = synth(), r1 = scoreRun(h, ansFor(h, (i) => i.id === "west-african-2"));
    expect(r1.scores["south-asian"]).toEqual({ accuracy: 1, plausibility: 1, dishAccuracy: 1, pairs: 32, plates: 8 });
    expect(r1.scores["west-african"]).toMatchObject({ accuracy: 0.875, plausibility: 1, dishAccuracy: 1 });
    expect(r1.plates.filter((p) => p.cuisine === "east-asian")).toHaveLength(8);
    const r2 = scoreRun(h, ansFor(h, (i) => i.id.startsWith("mediterranean-p"))).scores;
    expect([r2.mediterranean.plausibility < 0.85, r2["latin-american"].plausibility]).toEqual([true, 1]);
    const a3 = ansFor(h);
    for (const it of [...h.items, ...h.pantry].filter((i) => i.cuisine === "east-asian")) {
      for (const o of MEAL_OCCASIONS) if (a3[it.id][o] === 0.8) a3[it.id][o] = 0.68;
    }
    const loco = scoreRun(h, a3, true).scores;
    expect([loco["east-asian"].accuracy < 1, loco["south-asian"].accuracy]).toEqual([true, 1]);
    h.items[0].labels.snack = null; const a = ansFor(h); delete a[h.items[0].id].snack;
    expect(observations(h, a)).toHaveLength((h.items.length + h.pantry.length) * 4 - 1);
    delete a[h.items[1].id].lunch; expect(() => observations(h, a)).toThrow(/no answer/);
  });
  it("enforces verdict thresholds, review state, gate rules, and committed calibration file", () => {
    const edge = scores({}), low = scores({}), gap = scores({ plausibility: 0.97 });
    edge["west-african"] = { ...edge["west-african"], plausibility: 0.85 };
    edge["east-asian"] = { ...edge["east-asian"], plausibility: 0.95 };
    low.mediterranean = { ...low.mediterranean, plausibility: 0.84 };
    gap["latin-american"] = { ...gap["latin-american"], plausibility: 0.86 };
    const miss: Partial<Record<CalibrationCuisine, CuisineScore>> = scores({}); delete miss["west-african"];
    expect([calibrationVerdict(scores({})), calibrationVerdict(edge).passes,
      calibrationVerdict(scores({ accuracy: 0.5, dishAccuracy: 0.5 })).passes]).toEqual([{ passes: true, reasons: [] }, true, true]);
    expect(calibrationVerdict(low).reasons).toEqual(expect.arrayContaining([expect.stringMatching(/mediterranean: plate plausibility/)]));
    expect(calibrationVerdict(gap).reasons).toEqual([expect.stringMatching(/latin-american: plausibility .* below the best/)]);
    expect(calibrationVerdict(miss).reasons).toContain("west-african: not measured");
    for (const b of [{ pairs: ACCEPTANCE.minPairsPerCuisine - 1 }, { pairs: Number.NaN }, { plates: Number.POSITIVE_INFINITY },
      { pairs: 40.5 }, { plates: ACCEPTANCE.minPlatesPerCuisine - 1 }]) expect(calibrationVerdict(scores(b)).passes).toBe(false);
    const h = synth(), a = ansFor(h), rep = evaluate(h, "raw", a, META, gen);
    expect([rep.verdict, rep.plates.length]).toEqual([{ passes: true, reasons: [] }, CALIBRATION_CUISINES.length * 8]);
    expect(rep.perCuisine["north-american-european"]).toMatchObject({ accuracy: 1, plausibility: 1, plates: 8 });
    expect(rep.curatedOnlyPlausibility["south-asian"]).toBeLessThan(1);
    expect(storedCalibration(rep)).toMatchObject({ rubricVersion: OCCASION_RUBRIC_VERSION, holdoutReviewed: true });
    const sr = evaluate({ ...h, status: "seed", reviewedBy: null, reviewedAt: null }, "raw", a, META, gen);
    expect([sr.verdict.passes, storedCalibration(sr), OCCASION_CALIBRATION]).toEqual([false, null, null]);
    expect(occasionFacetGate()).toEqual({ open: false, reason: "no stored calibration report" });
    expect(occasionFacetGate(stored())).toMatchObject({ open: true, rubricVersion: OCCASION_RUBRIC_VERSION,
      thresholds: { breakfast: 0.6, lunch: 0.5, dinner: 0.4, snack: 0.55 } });
    for (const bad of [{ rubricVersion: 1 }, { holdoutReviewed: false }, { perCuisine: scores({ plausibility: 0.8 }) },
      { thresholds: { breakfast: 1, lunch: 0.5, dinner: 0.4, snack: 0.5 } }]) expect(occasionFacetGate(stored(bad)).open).toBe(false);
    expect(readFileSync(resolve(ROOT, "lib/foods/occasion-calibration.data.ts"), "utf8")).toBe(calibrationSource(OCCASION_CALIBRATION));
  });
  it("keeps the seed holdout unreviewed, balanced, savoury-aware, and rankPlates-compatible", () => {
    const raw = readFileSync(SEED, "utf8"), h = parseHoldout(JSON.parse(raw));
    expect([h.status, holdoutReviewed(h), h.items.length >= 60]).toEqual(["seed", false, true]);
    expect(JSON.parse(raw).note).toMatch(/reviewed by the owner/i);
    for (const c of CALIBRATION_CUISINES) {
      const own = h.items.filter((i) => i.cuisine === c), pantry = h.pantry.filter((i) => i.cuisine === c);
      expect([own.length >= 10, own.filter((i) => i.kind === "dish").length >= 3, pantry.length >= 9], c).toEqual([true, true, true]);
      expect(own.flatMap((i) => MEAL_OCCASIONS.filter((o) => i.labels[o] !== null)).length, c)
        .toBeGreaterThanOrEqual(ACCEPTANCE.minPairsPerCuisine);
      for (const role of ["protein", "carb", "fat"]) expect(pantry.some((i) => i.role === role), `${c} ${role}`).toBe(true);
      const plates = MEAL_OCCASIONS.flatMap((o) => rankPlatesGenerator(pantry, o, {}));
      expect(plates.length, c).toBeGreaterThanOrEqual(ACCEPTANCE.minPlatesPerCuisine);
      for (const p of plates) expect(p.foodIds.every((id) => pantry.some((i) => i.id === id))).toBe(true);
    }
    const lbl = (id: string) => h.items.find((i) => i.id === id)?.labels;
    expect([lbl("japanese-breakfast-set")?.breakfast, lbl("congee")?.breakfast, lbl("akara")?.breakfast,
      lbl("canned-tuna")?.breakfast]).toEqual([true, true, true, false]);
    const wa = h.pantry.filter((i) => i.cuisine === "west-african");
    const ev = pantryEvidence(wa.map(pantryFood), { [wa[0].id]: { breakfast: 0.8 } });
    expect([Object.values(ev.facets ?? {}), ev.history]).toEqual([[{ breakfast: 0.8 }], {}]);
  });
});
