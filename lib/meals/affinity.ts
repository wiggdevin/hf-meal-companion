/** Occasion affinity ladder (history > curated > facets > neutral) and side pairing. Pure. */
import type { Food } from "@/lib/foods";
import { pairingRank } from "@/lib/coach/meal-pairings";
import { CUISINE_SIDES } from "@/lib/meals/data/cuisine";
import { GENERIC_SIDES, type PairingFamily, type Sides } from "@/lib/meals/data/pairings";
import { withFacetPrior } from "@/lib/meals/facet-affinity";
import type { Occasion } from "@/lib/meals/occasion";
import { foodKey, mealFamily, type Part } from "@/lib/meals/parts";
import type { MealEvidence } from "@/lib/meals/snapshot";
import type { TemplateKey } from "@/lib/meals/templates";

type EvidenceSource = "history" | "curated" | "facets" | "neutral";
export type Scored = { score: number; source: EvidenceSource };

export const PAIR_FLOOR = 0.3;
export const NEUTRAL = 0.5;

export function affinity(food: Food, occasion: Occasion, untimed = false, evidence?: MealEvidence | null): Scored {
  const key = foodKey(food);
  const prior = withFacetPrior(curatedAffinity(food, occasion, untimed), evidence?.facets?.[key]?.[occasion], occasion, untimed);
  const own = untimed ? undefined : evidence?.history[key]?.[occasion];
  return own === undefined ? prior : { score: Math.max(own, prior.score), source: "history" };
}

export function curatedAffinity(food: Food, occasion: Occasion, untimed = false): Scored {
  const family = mealFamily(food.name);
  if (!family) return { score: NEUTRAL, source: "neutral" };
  if (untimed) return { score: family.never.length === 0 ? 0.8 : NEUTRAL, source: "curated" };
  if (occasion === "other") return { score: NEUTRAL, source: "neutral" };
  if (family.usual.includes(occasion)) return { score: 1, source: "curated" };
  return { score: family.never.includes(occasion) ? 0.15 : 0.6, source: "curated" };
}

type SidePart = Exclude<Part, "anchor" | "protein">;
const familySides = (f: PairingFamily, t: TemplateKey): Sides | null =>
  f[t] ?? (t === "snack" ? f.breakfast : undefined) ?? f.main ?? f.breakfast ?? null;
const extras = (familyKey: string, template: TemplateKey, part: SidePart) =>
  CUISINE_SIDES.filter((r) => r.family === familyKey && r.template === template).flatMap((r) => r.sides[part] ?? []);

function sideWords(family: PairingFamily | null, template: TemplateKey, part: SidePart): string[] {
  if (!family) return [...GENERIC_SIDES[template][part], ...extras("*", template, part)];
  const own = familySides(family, template);
  const base = own ? [...own[part]] : [];
  // Empty curated list means "not with this"; cuisine extras must not reopen it.
  return base.length || !own ? [...base, ...extras(family.key, template, part)] : base;
}

function rankIn(name: string, words: readonly string[]): number {
  const rank = pairingRank(name, words);
  return rank >= 0 ? rank : pairingRank(name, words.map((w) => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w)));
}

export function pairScore(anchor: Food | null, side: Food, part: Part, template: TemplateKey, occasion: Occasion): Scored {
  if (part === "anchor") return { score: 1, source: "curated" };
  if (part === "protein") {
    const own = mealFamily(side.name);
    if (!own) return { score: 0.45, source: "neutral" };
    return { score: own.never.includes(occasion) ? 0.1 : own.usual.includes(occasion) ? 0.8 : 0.45, source: "curated" };
  }
  const genericListed = rankIn(side.name, sideWords(null, template, part)) >= 0;
  const family = anchor ? mealFamily(anchor.name) : null;
  if (!family || !familySides(family, template)) {
    return genericListed ? { score: 0.65, source: "curated" } : { score: NEUTRAL, source: "neutral" };
  }
  const words = sideWords(family, template, part);
  if (words.length === 0) return { score: 0.1, source: "curated" };
  const rank = rankIn(side.name, words);
  return rank >= 0
    ? { score: 0.7 + 0.3 * (1 - rank / words.length), source: "curated" }
    : { score: genericListed ? 0.5 : 0.4, source: "curated" };
}
