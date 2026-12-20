import { describe, expect, it } from "vitest";
import { BREAKFAST, eats, F } from "@/tests/helpers/meal-foods";
import type { Food } from "@/lib/foods";
import { affinity as af, NEUTRAL, pairScore, PAIR_FLOOR } from "./affinity";
import {
  FACET_PROMOTE_FLOOR as FLOOR, FACET_SCORE_MAX as MAX, FACET_SCORE_MIN as MIN,
  facetOccasionScore as fScore, withFacetPrior as wf,
} from "./facet-affinity";
import { historyScores, historyWindowStart, type HistoryLog } from "./history";
import { foodKey } from "./parts";
import { rankPlates } from "./plate";
import type { MealEvidence } from "./snapshot";

const TODAY = "2026-10-04";
const MM: Food = { ...F.eggs, id: "moi-moi", name: "Moi moi" };
const key = foodKey(MM);
const ev = (x: Partial<MealEvidence> = {}): MealEvidence => ({
  accountId: "a", computedAt: `${TODAY}T08:00:00.000Z`, history: {}, ...x });
const ago = (n: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const tuna = (...ages: number[]): HistoryLog[] => ages.map((a) => ({ food: "tuna", occasion: "breakfast", localDate: ago(a) }));
const hs = (...ages: number[]) => historyScores(tuna(...ages), TODAY);
const tEv = (...ages: number[]) => ev({ history: Object.fromEntries(Object.entries(hs(...ages))
  .map(([id, r]) => [id === "tuna" ? "tuna, canned in water" : id, r])) });
const anc = (p: { rows: { part: string; food: { id: string } }[] }) => p.rows.find((r) => r.part === "anchor")?.food.id;
const input = { date: TODAY, slot: "meal-1", occasion: "breakfast" as const, target: BREAKFAST,
  foods: eats(F.eggs, F.yogurt, F.toast, F.tuna, F.banana, F.oliveOil) };

describe("facetOccasionScore, withFacetPrior and history", () => {
  it.each<[string, () => void]>([
    ["abstains below threshold / unusable", () => ([[0.39, 0.4], [undefined, 0.4], [NaN, 0.4], [1.2, 0.4], [0.9, 0], [0.9, 1]] as const)
      .forEach(([p, t]) => expect(fScore(p, t)).toBeNull())],
    ["keeps p = 0.5 neutral at every threshold (D6)", () => {
      for (let t = 0.01; t < 1; t += 0.01) expect(fScore(0.5, t), String(t)).toBeNull();
      expect(fScore(FLOOR - 0.001, 0.2)).toBeNull();
    }],
    ["lifts linearly MIN -> MAX", () => {
      const mid = fScore(0.8, 0.4) as number;
      expect([fScore(0.8, 0.8), fScore(FLOOR, 0.4), fScore(1, 0.4)]).toEqual([MIN, MIN, MAX]);
      expect(mid > MIN && mid < MAX && MIN > NEUTRAL && MAX < af(F.eggs, "breakfast").score).toBe(true);
    }],
    ["facet lifts unknown food", () => expect([af(MM, "breakfast"), wf(af(MM, "breakfast"), 0.8, "breakfast")])
      .toEqual([{ score: NEUTRAL, source: "neutral" }, { score: 0.8, source: "facets" }])],
    ["never overrides curated usual/never", () => {
      const [u, n] = [af(F.eggs, "breakfast"), af(F.tuna, "breakfast")];
      expect([n.source, wf(u, 0.6, "breakfast"), wf(n, 0.85, "breakfast")]).toEqual(["curated", u, n]);
    }],
    ["never penalises low/missing facet", () => {
      const pr = af(MM, "dinner");
      expect([wf(pr, 0.1, "dinner"), wf(pr, undefined, "dinner"), wf(pr, 0.99, "dinner")])
        .toEqual([pr, pr, { score: MAX, source: "facets" }]);
    }],
    ["silent for overnight or untimed slot", () => expect([wf(af(MM, "other"), 0.8, "other"),
      wf(af(MM, "breakfast", true), 0.8, "breakfast", true)]).toEqual([af(MM, "other"), af(MM, "breakfast", true)])],
    ["reads facet score from snapshot evidence", () =>
      expect([af(MM, "breakfast", false, ev({ facets: { [key]: { breakfast: 0.8 } } })), af(MM, "breakfast", false, ev())])
        .toEqual([{ score: 0.8, source: "facets" }, { score: NEUTRAL, source: "neutral" }])],
    ["ranks history > curated > facets", () =>
      expect([af(F.tuna, "breakfast", false, ev({ facets: { [foodKey(F.tuna)]: { breakfast: 0.85 } } })).source,
        af(MM, "breakfast", false, ev({ facets: { [key]: { breakfast: 0.7 } }, history: { [key]: { breakfast: 0.9 } } }))])
        .toEqual(["curated", { score: 0.9, source: "history" }])],
    ["counts after 3 distinct days in 90", () => expect([hs(1, 2), historyScores([...tuna(1, 2), ...tuna(2)], TODAY),
      (hs(1, 2, 3).tuna?.breakfast ?? 0) > 0.85]).toEqual([{}, {}, true])],
    ["reads bounded 90-day window", () => expect([historyWindowStart(TODAY), hs(1, 2, 90),
      historyScores([...tuna(1, 2), { food: "tuna", occasion: "breakfast", localDate: "2026-10-09" }], TODAY),
      hs(1, 2, 89).tuna?.breakfast !== undefined]).toEqual([ago(89), {}, {}, true])],
    ["weighs recent and frequent days higher", () => {
      const [r, o, d] = [hs(1, 2, 3), hs(80, 81, 82), hs(...Array.from({ length: 30 }, (_, i) => i))]
        .map((x) => x.tuna?.breakfast ?? 0);
      expect(r > o && d > r && d <= 1 && o >= 0.75).toBe(true);
    }],
    ["keeps occasions apart", () =>
      expect(historyScores([1, 2, 3].map((a) => ({ food: "tuna", occasion: "lunch", localDate: ago(a) })), TODAY))
        .toEqual({ tuna: { lunch: expect.any(Number) } })],
    ["without history eggs/yogurt outrank tuna", () => expect([["eggs", "yogurt"].includes(anc(rankPlates(input).plates[0]) ?? ""),
      af(F.tuna, "breakfast").source, af(F.tuna, "breakfast", false, tEv(1, 2))]).toEqual([true, "curated", af(F.tuna, "breakfast")])],
    ["with 3 days tuna anchors breakfast without banana", () => {
      const e = tEv(1, 3, 5);
      const a = af(F.tuna, "breakfast", false, e);
      const tp = rankPlates({ ...input, evidence: e }).plates.filter((p) => anc(p) === "tuna");
      expect(a.source === "history" && a.score > af(F.tuna, "breakfast").score && tp.length > 0 && tp[0].affinity.source === "history")
        .toBe(true);
      expect([af(F.eggs, "breakfast", false, e), af(F.tuna, "breakfast", true, e),
        tp[0].score > (rankPlates(input).plates.find((p) => anc(p) === "tuna")?.score ?? 0),
        pairScore(F.tuna, F.banana, "fruit", "breakfast", "breakfast").score < PAIR_FLOOR,
        tp.every((p) => !p.rows.some((r) => r.food.id === "banana")), tp[0].rows.some((r) => r.food.id === "toast")])
        .toEqual([af(F.eggs, "breakfast"), af(F.tuna, "breakfast", true), true, true, true, true]);
    }],
    ["tuna+banana never forms a plate", () => {
      const { plates, shortage } = rankPlates({ ...input, foods: eats(F.tuna, F.banana), evidence: tEv(1, 3, 5) });
      expect([plates.filter((p) => p.rows.some((r) => r.food.id === "banana") && anc(p) === "tuna"),
        shortage?.missing.includes("starch")]).toEqual([[], true]);
    }],
  ])("%s", (_, check) => check());
});
