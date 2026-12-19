/** NHANES Day 1 co-consumption pair rates (in-memory occasions only; H1/H3). */
import type { CoRow } from "@/lib/foods/pairing/schema";
import { pairKey, PAIR_FLOOR, type CuratedPair } from "@/lib/foods/pairing/table";
import { MIN_EFFECTIVE_N } from "@/lib/foods/universe/prior";
import type { TemplateKey } from "@/lib/meals/templates";
import type { Occasion } from "@/scripts/pairing/occasions";
import { add, roundTo } from "@/scripts/priors/artifact-io";
import { kishN, stratumClusters, taylorVariance } from "@/scripts/priors/panel";

export const ANCHOR_GRAMS = 10, SIDE_GRAMS = 10, FAT_GRAMS = 3;
export const CO_TRANSFORM = "co = lift / (1 + lift), lift = rate / base_rate";
export type CoInputs = {
  occasions: readonly Occasion[]; clusters: number; pairs: readonly CuratedPair[];
  expand: (release: number, code: string) => { shares: ReadonlyMap<string, number> };
  familyOf: ReadonlyMap<string, string>; sideIsFat: ReadonlyMap<string, boolean>;
};
export const coFeature = (row: Pick<CoRow, "rate" | "base_rate">): number => {
  const lift = row.rate / row.base_rate;
  return lift / (1 + lift);
};
type Cell = { X: number; Xk: Float64Array; byRespondent: Map<number, number> };

export function coConsumption(input: CoInputs): CoRow[] {
  const K = input.clusters, stratumOf = new Int32Array(K).fill(-1);
  const total = new Map<TemplateKey, number>(), sideTotal = new Map<string, number>();
  const cells = new Map<string, Cell>(), Y = new Map<string, number>(), Yk = new Map<string, Float64Array>();
  const wanted = new Set(input.pairs.map((p) => pairKey(p.anchor, p.side, p.template)));
  for (const occ of input.occasions) {
    const { weight: w, template: T, cluster: k } = occ;
    stratumOf[k] = occ.stratum;
    const grams = new Map<string, number>();
    for (const [code, amt] of occ.foods) for (const [key, sh] of input.expand(occ.release, code).shares) add(grams, key, amt * sh);
    const familyGrams = new Map<string, number>(), sides: string[] = [];
    for (const [key, amt] of grams) {
      const fam = input.familyOf.get(key);
      if (fam) add(familyGrams, fam, amt);
      const fat = input.sideIsFat.get(key);
      if (fat !== undefined && amt >= (fat ? FAT_GRAMS : SIDE_GRAMS)) sides.push(key);
    }
    add(total, T, w);
    for (const side of sides) add(sideTotal, `${side}|${T}`, w);
    for (const [fam, amt] of familyGrams) {
      if (amt < ANCHOR_GRAMS) continue;
      const cellKey = `${fam}|${T}`, cell = cells.get(cellKey) ?? { X: 0, Xk: new Float64Array(K), byRespondent: new Map() };
      cell.X += w; cell.Xk[k] += w; add(cell.byRespondent, occ.respondent, w); cells.set(cellKey, cell);
      for (const side of sides) {
        const key = pairKey(fam, side, T);
        if (!wanted.has(key)) continue;
        add(Y, key, w);
        const own = Yk.get(key) ?? new Float64Array(K);
        own[k] += w; Yk.set(key, own);
      }
    }
  }
  const byStratum = stratumClusters(stratumOf), kish = new Map([...cells].map(([k, c]) => [k, kishN(c.byRespondent.values())]));
  const rows: CoRow[] = [];
  for (const p of input.pairs) {
    if (!(p.b >= PAIR_FLOOR)) continue;
    const cellKey = `${p.anchor}|${p.template}`, cell = cells.get(cellKey), T = total.get(p.template) ?? 0;
    const base = T > 0 ? (sideTotal.get(`${p.side}|${p.template}`) ?? 0) / T : 0;
    if (!cell || !(cell.X > 0) || !(base > 0)) continue;
    const key = pairKey(p.anchor, p.side, p.template), r = (Y.get(key) ?? 0) / cell.X, own = Yk.get(key);
    const v = taylorVariance(byStratum, r, cell.X, (k) => (own ? own[k] : 0), (k) => cell.Xk[k]);
    const nEff = Math.floor(Math.min(cell.byRespondent.size, v > 0 ? (r * (1 - r)) / v : kish.get(cellKey) ?? 0));
    if (nEff >= MIN_EFFECTIVE_N && roundTo(base, 6) !== 0) {
      rows.push({ anchor: p.anchor, side: p.side, template: p.template, rate: roundTo(r, 6), base_rate: roundTo(base, 6), n_eff: nEff });
    }
  }
  return rows.sort((a, b) => (pairKey(a.anchor, a.side, a.template) < pairKey(b.anchor, b.side, b.template) ? -1 : 1));
}
