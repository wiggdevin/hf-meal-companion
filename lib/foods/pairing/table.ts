/** Pure pairing table: curated score B adjusted by authorized offline evidence (all weights ship at 0). */
import { sha256Hex } from "@/lib/foods/sha256";
import type { TemplateKey } from "@/lib/meals/templates";

export const PAIR_FLOOR = 0.3, PAIR_JEV_TARGET_WEIGHT = 0.15, PAIR_CO_TARGET_WEIGHT = 0.2, PAIR_COMP_TARGET_WEIGHT = 0.05;
export const PAIR_FEATURES = ["co", "jev", "comp"] as const;
export type PairFeature = (typeof PAIR_FEATURES)[number];
export type PairWeights = Readonly<Record<PairFeature, number>>;
export type PairFeatures = Partial<Record<PairFeature, number>>;
export const PAIR_WEIGHTS: PairWeights = { co: 0, jev: 0, comp: 0 };
export const PAIRING_CURATED_SHA256 = "ecf63656125ac83060ec99b991ad113547beca87bd9553c4b864ed88664f049e";
export const PAIRING_TABLE_VERSION = "pairing-1.0.0", PAIRING_DIR = "lib/foods/pairing/artifacts";
export const CO_FILE = "co-consumption.json", TABLE_FILE = "pairing-table.json", PAIRING_MANIFEST_FILE = "pairing-manifest.json";
export const PAIR_TEMPLATES: readonly TemplateKey[] = ["breakfast", "main", "snack"];
export const SIDE_PARTS = ["starch", "veg", "fat", "fruit"] as const;
export type SidePart = (typeof SIDE_PARTS)[number];
export const TEMPLATE_SIDE_PARTS: Readonly<Record<TemplateKey, readonly SidePart[]>> = { breakfast: ["starch", "fruit", "veg", "fat"], main: ["starch", "veg", "fat"], snack: ["fruit", "starch", "fat"] };
export type PairRow = { anchor: string; side: string; template: TemplateKey; part: SidePart; b: number; pair: number } & PairFeatures;
export type PairingTable = { type: "pairing"; version: string; weights: PairWeights; floor: number; absent: PairFeature[]; rows: PairRow[] };
export type CuratedPair = { anchor: string; side: string; template: TemplateKey; part: SidePart; b: number };

const round3 = (v: number) => Math.round(v * 1000) / 1000;
export const pairKey = (anchor: string, side: string, template: TemplateKey) => `${anchor}|${side}|${template}`;
export function pairWithFeatures(b: number, features: PairFeatures, weights: PairWeights = PAIR_WEIGHTS): number {
  if (!(b >= PAIR_FLOOR)) return b;
  let raw = b;
  for (const f of PAIR_FEATURES) if (features[f] !== undefined && weights[f] !== 0) raw += weights[f] * (features[f]! - b);
  return round3(Math.min(1, Math.max(PAIR_FLOOR, raw)));
}
export function buildPairingTable(pairs: readonly CuratedPair[], features: Partial<Record<PairFeature, ReadonlyMap<string, number> | null>>, weights: PairWeights = PAIR_WEIGHTS, version = PAIRING_TABLE_VERSION): PairingTable {
  const shipped = PAIR_FEATURES.filter((f) => weights[f] !== 0 && (features[f]?.size ?? 0) > 0), rows: PairRow[] = [];
  for (const pair of pairs) {
    if (!(pair.b >= PAIR_FLOOR)) continue;
    const key = pairKey(pair.anchor, pair.side, pair.template), own: PairFeatures = {};
    for (const f of shipped) { const v = features[f]!.get(key); if (v !== undefined) own[f] = round3(v); }
    if (!Object.keys(own).length) continue;
    const b = round3(pair.b);
    rows.push({ anchor: pair.anchor, side: pair.side, template: pair.template, part: pair.part, b, ...own, pair: pairWithFeatures(b, own, weights) });
  }
  rows.sort((a, b) => (pairKey(a.anchor, a.side, a.template) < pairKey(b.anchor, b.side, b.template) ? -1 : 1));
  return { type: "pairing", version, weights: { ...weights }, floor: PAIR_FLOOR, absent: PAIR_FEATURES.filter((f) => !shipped.includes(f)), rows };
}
export const pairingIndex = (table: PairingTable): ReadonlyMap<string, PairRow> => new Map(table.rows.map((r) => [pairKey(r.anchor, r.side, r.template), r]));
export function adjustedPair(index: ReadonlyMap<string, PairRow> | null, table: PairingTable | null, anchor: string, side: string, template: TemplateKey, b: number): number {
  const row = index?.get(pairKey(anchor, side, template));
  if (!row || !table) return b;
  const features: PairFeatures = {};
  for (const f of PAIR_FEATURES) if (row[f] !== undefined) features[f] = row[f];
  return pairWithFeatures(b, features, table.weights);
}
export const rowsCuratedHash = (rows: readonly Pick<PairRow, "anchor" | "side" | "template" | "b">[]) => sha256Hex(rows.map((r) => `${pairKey(r.anchor, r.side, r.template)}=${r.b}`).join("\n"));
