/** pref-2 taste scoring and plate multiplier. Ranking only: imports only lib/meals/occasion.ts. */
import { OCCASIONS, type Occasion } from "@/lib/meals/occasion";

export type Tier = "core" | "common" | "occasional";
export const PREFERENCE_VERSION = "pref-2";
export const PREFERENCE_WEIGHTS = {
  prior: 0.2, direct: 0.45, cuisine: 0.15, rules: 0.05, rulesCap: 0.2, zCap: 0.8, quantum: 0.01,
  priorCap: 1.5, favored: 1.2, dislike: -1.6, eaten: 0.7, chosen: 0.5, notThis: -0.7,
  shop: 0.2, pantry: 0.2, directCap: 2, fadeHalf: 12, fadeZeroAt: 60,
  spread: 0.2, spreadCap: 0.1, maxNeighbours: 8, dislikeEdge: 0.7,
  tiers: { core: 1, common: 0.6, occasional: 0.3 } satisfies Record<Tier, number>, recipeTastePoints: 6,
} as const;
const W = PREFERENCE_WEIGHTS;

export type FoodSignals = { favored?: boolean; disliked?: boolean; eaten?: number; chosen?: number; notThis?: Partial<Record<Occasion, number>>; shop?: number; pantry?: number };
export type SubstituteNeighbour = { key: string; k: number; sensory?: boolean };
export type PreferenceFood = { key: string; prior?: number; signals?: FoodSignals; cuisineTiers?: readonly Tier[]; rules?: number; neighbours?: readonly SubstituteNeighbour[] };
export type PreferenceInput = { episodes: number; foods: readonly PreferenceFood[] };
export type PreferenceReasonCode = "favored" | "disliked" | "eaten" | "chosen" | "not_this" | "on_list" | "in_pantry" | "like_liked" | "like_disliked" | "cuisine" | "popular" | "less_common" | "soft_rule";
type PreferenceReason = { code: PreferenceReasonCode; contribution: number; occasions?: Occasion[] };
export type PreferenceTerms = { z: number; prior: number; direct: number; spread: number; retained: number; cuisine: number; rules: number };
export type FoodPreference = { key: string; base: PreferenceTerms; byOccasion: Record<Occasion, PreferenceTerms>; reasons: PreferenceReason[] };
export type TasteEntry = { base: number; occasion?: Partial<Record<Occasion, number>> };
export type TasteValues = Readonly<Record<string, TasteEntry>>;
export type TasteItem = { key: string; amount: number };

const clip = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const finite = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const round4 = (v: number) => Math.round(v * 10_000) / 10_000 + 0;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const quantizeZ = (z: number) => {
  if (!Number.isFinite(z)) return 0;
  const steps = 1 / W.quantum;
  return Math.round(clip(z, -W.zCap, W.zCap) * steps) / steps + 0;
};
export const priorFade = (episodes: number) => { const m = count(episodes); return m >= W.fadeZeroAt ? 0 : 2 ** (-m / W.fadeHalf); };

const hasDirectEvidence = (s: FoodSignals | undefined, o: Occasion | null) =>
  !!s && (s.favored === true || s.disliked === true || count(s.eaten) > 0 || count(s.chosen) > 0 || count(s.shop) > 0 || count(s.pantry) > 0 || (o !== null && count(s.notThis?.[o]) > 0));

const directParts = (s: FoodSignals | undefined, o: Occasion | null, dislike: boolean): [PreferenceReasonCode, number][] => [
  ["favored", s?.favored === true ? W.favored : 0], ["disliked", dislike && s?.disliked === true ? W.dislike : 0],
  ["eaten", W.eaten * Math.log1p(count(s?.eaten))], ["chosen", W.chosen * Math.log1p(count(s?.chosen))],
  ["on_list", W.shop * Math.min(1, count(s?.shop))], ["in_pantry", W.pantry * Math.min(1, count(s?.pantry))],
  ["not_this", o === null ? 0 : W.notThis * Math.log1p(count(s?.notThis?.[o]))],
];
const directRaw = (s: FoodSignals | undefined, o: Occasion | null, dislike: boolean) => (s ? directParts(s, o, dislike).reduce((sum, [, v]) => sum + v, 0) : 0);
export const directEvidence = (s: FoodSignals | undefined, o: Occasion | null) => clip(directRaw(s, o, true), -W.directCap, W.directCap);

export function spreadEvidence(key: string, neighbours: readonly SubstituteNeighbour[] | undefined, signalsOf: (k: string) => FoodSignals | undefined): number {
  const seen = new Set<string>();
  const edges = (neighbours ?? [])
    .filter((e) => typeof e.key === "string" && e.key !== key && typeof e.k === "number" && Number.isFinite(e.k) && e.k > 0 && e.k <= 1)
    .sort((a, b) => b.k - a.k || cmp(a.key, b.key))
    .filter((e) => !seen.has(e.key) && !!seen.add(e.key)).slice(0, W.maxNeighbours);
  const total = edges.reduce((sum, e) => sum + e.k, 0);
  if (total <= 0) return 0;
  // Neighbour dislike spreads only along a reviewed sensory edge with K >= 0.7; never "Not this".
  const weighted = edges.reduce((sum, e) => sum + e.k * clip(directRaw(signalsOf(e.key), null, e.sensory === true && e.k >= W.dislikeEdge), -W.directCap, W.directCap), 0);
  return clip((W.spread * weighted) / total, -W.spreadCap, W.spreadCap);
}

function termsFor(food: PreferenceFood, occasion: Occasion | null, fade: number, spread: number): PreferenceTerms {
  const prior = W.prior * fade * clip(finite(food.prior), -W.priorCap, W.priorCap);
  const direct = hasDirectEvidence(food.signals, occasion);
  const d = directEvidence(food.signals, occasion);
  const own = W.direct * d;
  // Retain neighbour estimate as a directional floor so faint direct evidence never reverses it.
  const personal = direct ? (own >= 0 ? Math.max(own, spread) : Math.min(own, spread)) : spread;
  const cuisine = W.cuisine * Math.max(0, ...(food.cuisineTiers ?? []).map((t) => W.tiers[t] ?? 0));
  const rules = clip(W.rules * finite(food.rules), -W.rulesCap, W.rulesCap);
  return {
    z: quantizeZ(prior + personal + cuisine + rules), prior: round4(prior), direct: round4(direct ? own : 0),
    spread: round4(direct ? 0 : spread), retained: round4(direct ? personal - own : 0), cuisine: round4(cuisine), rules: round4(rules),
  };
}

function reasonsFor(food: PreferenceFood, base: PreferenceTerms, byOccasion: Record<Occasion, PreferenceTerms>, hasBaseDirect: boolean): PreferenceReason[] {
  const personal = (t: PreferenceTerms) => t.direct + t.spread + t.retained;
  const reasons: PreferenceReason[] = [];
  const add = (code: PreferenceReasonCode, contribution: number, occasions?: Occasion[]) => {
    const v = round4(contribution);
    if (v !== 0) reasons.push({ code, contribution: v, ...(occasions ? { occasions } : {}) });
  };
  const parts = directParts(food.signals, null, true).filter(([code]) => code !== "not_this");
  const raw = parts.reduce((sum, [, v]) => sum + v, 0);
  const scale = raw === 0 ? 0 : clip(raw, -W.directCap, W.directCap) / raw;
  for (const [code, v] of parts) add(code, W.direct * v * scale);
  for (const o of OCCASIONS) if (count(food.signals?.notThis?.[o]) > 0) add("not_this", personal(byOccasion[o]) - personal(base), [o]);
  const spread = hasBaseDirect ? base.retained : base.spread;
  if (spread !== 0) add(spread > 0 ? "like_liked" : "like_disliked", spread);
  add("cuisine", base.cuisine);
  add(base.prior >= 0 ? "popular" : "less_common", base.prior);
  add("soft_rule", base.rules);
  return reasons.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution) || cmp(a.code, b.code));
}

export function preferenceScores(input: PreferenceInput): Record<string, FoodPreference> {
  const fade = priorFade(input.episodes);
  const byKey = new Map<string, PreferenceFood>();
  for (const food of input.foods) if (typeof food.key === "string" && !byKey.has(food.key)) byKey.set(food.key, food);
  const out = new Map<string, FoodPreference>();
  for (const key of [...byKey.keys()].sort()) {
    const food = byKey.get(key)!;
    const spread = spreadEvidence(key, food.neighbours, (k) => byKey.get(k)?.signals);
    const base = termsFor(food, null, fade, spread);
    const byOccasion = Object.fromEntries(OCCASIONS.map((o) => [o, termsFor(food, o, fade, spread)])) as Record<Occasion, PreferenceTerms>;
    out.set(key, { key, base, byOccasion, reasons: reasonsFor(food, base, byOccasion, hasDirectEvidence(food.signals, null)) });
  }
  return Object.fromEntries(out);
}

export function tasteValues(scores: Readonly<Record<string, FoodPreference>>): Record<string, TasteEntry> {
  const out = new Map<string, TasteEntry>();
  for (const key of Object.keys(scores).sort()) {
    const { base, byOccasion } = scores[key];
    const occasion: Partial<Record<Occasion, number>> = {};
    for (const o of OCCASIONS) if (byOccasion[o].z !== base.z) occasion[o] = byOccasion[o].z;
    if (base.z !== 0 || Object.keys(occasion).length) out.set(key, Object.keys(occasion).length ? { base: base.z, occasion } : { base: base.z });
  }
  return Object.fromEntries(out);
}

export function tasteZ(values: TasteValues | undefined, key: string, occasion: Occasion | null): number {
  const entry = values && Object.hasOwn(values, key) ? values[key] : undefined;
  if (!entry) return 0;
  const raw = occasion !== null && entry.occasion && Object.hasOwn(entry.occasion, occasion) ? entry.occasion[occasion] : entry.base;
  return typeof raw === "number" && Number.isFinite(raw) ? clip(raw, -W.zCap, W.zCap) : 0;
}

export const hasTasteValues = (values: TasteValues | undefined): values is TasteValues => !!values && Object.keys(values).length > 0;

export function tasteMultiplier(items: readonly TasteItem[], values: TasteValues | undefined, occasion: Occasion | null): number {
  const raw = items.map((item) => count(item.amount));
  const largest = Math.max(0, ...raw);
  const amounts = largest > 0 && Number.isFinite(largest) ? raw.map((a) => a / largest) : raw;
  const total = amounts.reduce((sum, a) => sum + a, 0);
  if (!(total > 0) || !Number.isFinite(total)) return 1;
  return Math.exp(items.reduce((sum, item, i) => sum + (amounts[i] / total) * tasteZ(values, item.key, occasion), 0));
}

export const recipeTastePoints = (ingredients: readonly TasteItem[], values: TasteValues | undefined, occasion: Occasion | null = null) =>
  W.recipeTastePoints * (tasteMultiplier(ingredients, values, occasion) - 1);
