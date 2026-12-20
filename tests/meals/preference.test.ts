// Phase 18 W7 (pref-2, D8): acceptance 2 (pinned values and spread) and acceptance 3 (monotonicity).
import { describe, expect, it } from "vitest";
import { TIERS } from "@/lib/foods/universe/vocabulary";
import { planDay } from "@/lib/meals/day";
import { OCCASIONS, type Occasion } from "@/lib/meals/occasion";
import { foodKey } from "@/lib/meals/parts";
import { rankPlates } from "@/lib/meals/plate";
import { directEvidence, PREFERENCE_WEIGHTS, preferenceScores, priorFade, quantizeZ, recipeTastePoints, spreadEvidence,
  tasteMultiplier, tasteValues, tasteZ, type FoodSignals, type PreferenceFood, type PreferenceInput,
  type PreferenceTerms } from "@/lib/meals/preference";
import { BREAKFAST, eats, F, MAIN } from "@/tests/helpers/meal-foods";
import { rng } from "./_helpers";
const liked: FoodSignals = { favored: true };
const pfood = (key: string, signals?: FoodSignals, neighbours: PreferenceFood["neighbours"] = []): PreferenceFood =>
  ({ key, ...(signals ? { signals } : {}), neighbours });
const one = (f: PreferenceFood, ep = 0) => preferenceScores({ episodes: ep, foods: [f] })[f.key];
const pair = (sig: FoodSignals) => preferenceScores({ episodes: 0, foods: [pfood("venison", liked),
  pfood("bison", sig, [{ key: "venison", k: 0.8 }])] }).bison;
describe("pref-2 pinned values, spread, reasons, T, and monotonicity", () => {
  it("pins prior fade, tiers, D8 weights, directEvidence, and bounds 2,000 wild inputs to [-0.8, 0.8]", () => {
    expect([[0, 1], [12, 0.5], [36, 0.125], [60, 0], [500, 0], [Number.NaN, 1], [-5, 1]].map(([e]) => priorFade(e)))
      .toEqual([1, 0.5, 0.125, 0, 0, 1, 1]);
    expect([priorFade(59) > 0, Object.keys(PREFERENCE_WEIGHTS.tiers).sort()]).toEqual([true, [...TIERS].sort()]);
    for (const [f, ep, exp] of [[{ key: "a", prior: 1.5 }, 0, 0.3], [{ key: "a", prior: 1.5 }, 12, 0.15],
      [{ key: "a", prior: 1.5 }, 60, 0], [{ key: "a", signals: liked }, 0, 0.54],
      [{ key: "a", signals: { disliked: true } }, 0, -0.72], [{ key: "a", cuisineTiers: ["occasional", "core"] }, 0, 0.15],
      [{ key: "a", cuisineTiers: ["common"] }, 0, 0.09], [{ key: "a", rules: 3 }, 0, 0.15],
      [{ key: "a", rules: -5 }, 0, -0.2], [{ key: "a", rules: 100 }, 0, 0.2]] as [PreferenceFood, number, number][]) {
      expect(one(f, ep).base.z).toBe(exp);
    }
    expect(directEvidence({ eaten: Math.E - 1 }, null)).toBeCloseTo(0.7, 12);
    expect(directEvidence({ notThis: { lunch: 1 } }, "lunch")).toBeCloseTo(-0.7 * Math.log(2), 12);
    expect([directEvidence({ notThis: { lunch: 1 } }, "dinner"), directEvidence({ ...liked, eaten: 1e9, chosen: 1e9 }, null),
      quantizeZ(Number.NaN), Object.is(quantizeZ(-0.001), -0)]).toEqual([0, 2, 0, false]);
    const next = rng(7);
    const val = () => (next() < 0.2 ? [Number.NaN, Infinity, -1e9, 1e9, -3, 0][Math.floor(next() * 6)] : (next() - 0.3) * 40);
    for (let i = 0; i < 2_000; i += 1) {
      const foods: PreferenceFood[] = Array.from({ length: 4 }, (_, j) => ({
        key: `f${j}`, prior: val(), rules: val(), cuisineTiers: next() < 0.5 ? ["core"] : [],
        signals: { favored: next() < 0.5, disliked: next() < 0.5, eaten: val(), chosen: val(), shop: val(), pantry: val(),
          notThis: { lunch: val(), snack: val() } },
        neighbours: [0, 1, 2, 3].filter((k) => k !== j).map((k) => ({ key: `f${k}`, k: next() * 1.2, sensory: next() < 0.5 })),
      }));
      for (const s of Object.values(preferenceScores({ episodes: val(), foods }))) {
        for (const t of [s.base, ...OCCASIONS.map((o) => s.byOccasion[o])]) {
          expect(t.z >= -0.8 && t.z <= 0.8 && Math.abs(Math.round(t.z * 100) - t.z * 100) < 1e-9).toBe(true);
        }
      }
    }
  });
  it("enforces spread rules, sensory edges, 8-neighbour cap, and retained neighbour floor", () => {
    const lifted = preferenceScores({ episodes: 0, foods: [pfood("v", liked), pfood("b", undefined, [{ key: "v", k: 0.8 }])] }).b;
    expect([spreadEvidence("b", [], () => undefined), spreadEvidence("b", [{ key: "x", k: 0 }], () => undefined),
      spreadEvidence("b", [{ key: "b", k: 1 }], () => liked), one(pfood("b", undefined, [{ key: "v", k: 0.8 }])).base.spread,
      lifted.base.spread, lifted.base.z, lifted.reasons.map((r) => r.code).includes("like_liked")])
      .toEqual([0, 0, 0, 0, 0.1, 0.1, true]);
    for (const sig of [{ eaten: 2 }, { chosen: 1 }, liked, { disliked: true }, { shop: 1 }, { pantry: 1 }] as FoodSignals[]) {
      const b = pair(sig); expect([b.base.spread, ...OCCASIONS.map((o) => b.byOccasion[o].spread)].every((v) => v === 0)).toBe(true);
    }
    const nl = pair({ notThis: { lunch: 1 } });
    expect([nl.byOccasion.lunch.spread, nl.byOccasion.dinner.spread]).toEqual([0, 0.1]);
    for (const [edge, exp] of [[{ k: 0.7, sensory: true }, -0.1], [{ k: 0.95, sensory: true }, -0.1],
      [{ k: 0.69, sensory: true }, 0], [{ k: 0.95, sensory: false }, 0], [{ k: 0.95 }, 0]] as const) {
      expect(preferenceScores({ episodes: 0, foods: [pfood("okra", { disliked: true }),
        pfood("nopal", undefined, [{ key: "okra", ...edge }])] }).nopal.base.spread).toBe(exp);
    }
    const tr = preferenceScores({ episodes: 0, foods: [pfood("salmon", { notThis: { breakfast: 9, lunch: 9 } }),
      pfood("trout", undefined, [{ key: "salmon", k: 1, sensory: true }])] }).trout;
    const nine = Array.from({ length: 9 }, (_, i) => ({ key: `n${i}`, k: i === 8 ? 0.1 : 0.9 }));
    expect([[tr.base.z, ...OCCASIONS.map((o) => tr.byOccasion[o].z)].every((v) => v === 0),
      spreadEvidence("f", nine, (k) => (k === "n8" ? liked : undefined))]).toEqual([true, 0]);
    const weak = pair({ eaten: 0.01 }), strong = pair({ eaten: 3 }), against = pair({ disliked: true });
    expect([weak.base.spread, weak.base.z, weak.reasons.find((r) => r.code === "like_liked")?.contribution,
      strong.base.retained, strong.reasons.some((r) => r.code === "like_liked"), against.base.retained, against.base.z])
      .toEqual([0, 0.1, weak.base.retained, 0, false, 0, -0.72]);
    expect(weak.base.direct).toBeCloseTo(0.45 * 0.7 * Math.log1p(0.01), 4);
    expect(weak.base.retained).toBeCloseTo(0.1 - weak.base.direct, 4);
  });
  it("sums reasons, keeps __proto__ own, preserves empty taste, keeps T finite, and ranks plates", () => {
    const pre = (t: PreferenceTerms) => t.prior + t.direct + t.spread + t.retained + t.cuisine + t.rules;
    const cases: PreferenceFood[][] = [
      [{ key: "a", prior: 1, cuisineTiers: ["core"], rules: 2,
        signals: { ...liked, eaten: 50, chosen: 20, shop: 1, notThis: { lunch: 3 } } }],
      [pfood("a", { eaten: 0.01, notThis: { lunch: 1 } }, [{ key: "n", k: 0.8 }]), pfood("n", liked)],
      [pfood("a", { notThis: { dinner: 2 } }, [{ key: "n", k: 0.9 }]), pfood("n", { eaten: 4 })],
    ];
    for (const foods of cases) {
      const s = preferenceScores({ episodes: 6, foods }).a;
      const shared = s.reasons.filter((r) => !r.occasions).reduce((sum, r) => sum + r.contribution, 0);
      expect(shared).toBeCloseTo(pre(s.base), 3);
      for (const o of OCCASIONS) expect(shared + s.reasons.filter((r) => r.occasions?.includes(o))
        .reduce((sum, r) => sum + r.contribution, 0)).toBeCloseTo(pre(s.byOccasion[o]), 3);
    }
    expect(preferenceScores({ episodes: 6, foods: cases[0] }).a.base.direct).toBeCloseTo(0.45 * 2, 4);
    const pS = preferenceScores({ episodes: 0, foods: [{ key: "__proto__", signals: liked }] }), pV = tasteValues(pS);
    const vals = tasteValues(preferenceScores({ episodes: 0, foods: [
      { key: "a", signals: { ...liked, notThis: { lunch: 2 } } }, { key: "b" }] }));
    expect([Object.hasOwn(pS, "__proto__"), Object.hasOwn(pV, "__proto__"), tasteZ(pV, "__proto__", null),
      Object.keys(vals), vals.a.base, Object.keys(vals.a.occasion ?? {}), tasteZ(vals, "a", "lunch"),
      tasteZ(vals, "a", "dinner"), tasteZ(vals, "b", null), tasteZ({ x: { base: Number.NaN } }, "x", null),
      tasteZ({ x: { base: 9 } }, "x", null), tasteZ(vals, "toString", null),
      tasteMultiplier([{ key: "a", amount: 0 }], { a: { base: 0.5 } }, null), PREFERENCE_WEIGHTS.recipeTastePoints])
      .toEqual([true, true, 0.54, ["a"], 0.54, ["lunch"], vals.a.occasion?.lunch, 0.54, 0, 0, 0.8, 0, 1, 6]);
    expect(tasteMultiplier([{ key: "a", amount: 1e308 }, { key: "b", amount: 1e308 }], { a: { base: 0.5 } }, null))
      .toBeCloseTo(Math.exp(0.25), 12);
    expect(tasteMultiplier([{ key: "a", amount: 300 }, { key: "b", amount: 100 }],
      { a: { base: 0.5 }, b: { base: -0.5 } }, null)).toBeCloseTo(Math.exp(0.25), 12);
    expect(recipeTastePoints([{ key: "a", amount: 10 }], { a: { base: 0.5 } })).toBeCloseTo(6 * (Math.exp(0.5) - 1), 12);
    const input = { date: "2026-03-02", slot: "meal-1", occasion: "breakfast" as Occasion, target: BREAKFAST,
      foods: eats(F.eggs, F.yogurt, F.tofu, F.oats, F.toast, F.banana, F.blueberries, F.almonds) };
    const small = { ...input, foods: eats(F.eggs, F.oats, F.banana) }, tofu = foodKey(F.tofu);
    const best = rankPlates({ ...input, taste: { [tofu]: { base: 0.8 } } }).plates[0];
    expect([JSON.stringify(rankPlates({ ...small, taste: {} })),
      rankPlates(input).plates.every((p) => p.taste === undefined), best.anchorKey, (best.taste ?? 0) > 1])
      .toEqual([JSON.stringify(rankPlates(small)), true, tofu, true]);
  });
  it("holds best plate and z monotone across random cases and fills a day with numeric plate taste", () => {
    const pool = [F.eggs, F.yogurt, F.tofu, F.chicken, F.oats, F.toast, F.rice, F.banana, F.blueberries,
      F.broccoli, F.oliveOil, F.almonds], foods = eats(...pool), keys = pool.map(foodKey);
    const slots = [{ occasion: "breakfast" as Occasion, target: BREAKFAST, date: "2026-02-03" },
      { occasion: "lunch" as Occasion, target: MAIN, date: "2026-05-11" }];
    const randIn = (next: () => number): PreferenceInput => ({ episodes: next() * 80, foods: keys.map((key) => ({
      key, prior: (next() - 0.5) * 3, rules: next() < 0.3 ? (next() - 0.5) * 8 : 0, cuisineTiers: next() < 0.3 ? ["common"] : [],
      signals: next() < 0.5 ? {} : { favored: next() < 0.2, disliked: next() < 0.2, eaten: next() < 0.5 ? next() * 4 : 0,
        chosen: next() < 0.3 ? Math.floor(next() * 3) : 0, notThis: next() < 0.3 ? { lunch: 1, breakfast: 1 } : {} },
      neighbours: keys.filter((o) => o !== key && next() < 0.3)
        .map((o) => ({ key: o, k: 0.3 + next() * 0.7, sensory: next() < 0.5 })) })) });
    type Bump = (s: FoodSignals) => FoodSignals;
    const RAISE: [string, Bump][] = [["F", (s) => ({ ...s, favored: true })], ["H", (s) => ({ ...s, eaten: (s.eaten ?? 0) + 0.03 })],
      ["H+", (s) => ({ ...s, eaten: (s.eaten ?? 0) + 2 })], ["Q", (s) => ({ ...s, chosen: (s.chosen ?? 0) + 0.5 })]];
    const LOWER: [string, Bump][] = [["L", (s) => ({ ...s, disliked: true })], ["N", (s) => ({ ...s,
      notThis: { ...s.notThis, lunch: (s.notThis?.lunch ?? 0) + 1, breakfast: (s.notThis?.breakfast ?? 0) + 1 } })]];
    const bump = (inp: PreferenceInput, key: string, fn: Bump): PreferenceInput => ({ ...inp,
      foods: inp.foods.map((f) => (f.key === key ? { ...f, signals: fn(f.signals ?? {}) } : f)) });
    const bestFor = (inp: PreferenceInput, key: string, s: (typeof slots)[number]) => Math.max(0,
      ...rankPlates({ date: s.date, slot: "meal-1", occasion: s.occasion, target: s.target, foods,
        taste: tasteValues(preferenceScores(inp)) }).plates.filter((p) => p.rows.some((r) => foodKey(r.food) === key))
        .map((p) => p.score));
    for (let i = 0, next = rng(2026); i < 12; i += 1) {
      const inp = randIn(next), key = keys[Math.floor(next() * keys.length)];
      for (const s of slots) { const b = bestFor(inp, key, s);
        for (const [, fn] of RAISE) expect(bestFor(bump(inp, key, fn), key, s)).toBeGreaterThanOrEqual(b);
        for (const [, fn] of LOWER) expect(bestFor(bump(inp, key, fn), key, s)).toBeLessThanOrEqual(b); }
    }
    for (let i = 0, next = rng(99); i < 400; i += 1) {
      const inp = randIn(next), key = keys[Math.floor(next() * keys.length)], before = preferenceScores(inp);
      for (const [name, fn] of [...RAISE, ...LOWER]) {
        const after = preferenceScores(bump(inp, key, fn)), up = RAISE.some(([n]) => n === name);
        for (const other of keys) for (const o of OCCASIONS) {
          const [a, b] = [before[other].byOccasion[o].z, after[other].byOccasion[o].z];
          if (up) expect(b).toBeGreaterThanOrEqual(a); else expect(b).toBeLessThanOrEqual(a);
        }
      }
    }
    const plan = planDay("2026-06-01", [{ id: "meal-1" as const, clock: "07:30", target: BREAKFAST },
      { id: "meal-2" as const, clock: "12:30", target: MAIN }, { id: "meal-3" as const, clock: "19:00", target: MAIN }],
    foods, undefined, undefined, tasteValues(preferenceScores(randIn(rng(5)))));
    expect([plan.plates.length, plan.plates.every(({ plate }) => typeof plate.taste === "number")]).toEqual([3, true]);
  }, 60_000);
});
