/** Fixed W1c pair list, plate patterns, cuisine-balanced holdout candidates and Jev sample. */
import { sha256Hex } from "@/lib/foods/sha256";
import type { UniverseItem } from "@/lib/foods/universe/derive";
import { CUISINES, type CuisineKey } from "@/lib/foods/universe/vocabulary";
import { PAIR_OCCASIONS, type PairItem } from "@/lib/foods/pairing/questions";
import {
  PAIR_FLOOR, PAIR_TEMPLATES, pairKey, TEMPLATE_SIDE_PARTS, type CuratedPair, type SidePart,
} from "@/lib/foods/pairing/table";
import { pairScore } from "@/lib/meals/affinity";
import { mealFamily } from "@/lib/meals/parts";
import type { TemplateKey } from "@/lib/meals/templates";
import { universeItems } from "@/scripts/priors/inputs";
import { prng, shuffle } from "@/scripts/priors/metrics";

export { universeItems };
export type FixedPair = CuratedPair & {
  id: string; anchorName: string; sideName: string; occasion: PairItem["occasion"]; cuisines: CuisineKey[];
};
export type Family = { key: string; representative: UniverseItem; members: string[] };
export type PlatePattern = PairItem & { anchorFamily: string; template: TemplateKey; kind: "usual" | "unusual" };
export type HoldoutPair = FixedPair & { cuisine: CuisineKey };
export const HOLDOUT_PER_CUISINE = 36;
const PLATE_PARTS: Readonly<Record<TemplateKey, readonly SidePart[]>> = {
  breakfast: ["starch", "fruit"], main: ["starch", "veg"], snack: ["fruit"],
};
const BANDS = [
  { take: 14, test: (b: number) => b >= 0.7 }, { take: 14, test: (b: number) => b >= PAIR_FLOOR && b < 0.7 },
  { take: 8, test: (b: number) => b < PAIR_FLOOR },
] as const;
const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const pairId = (a: string, s: string, t: TemplateKey) => `${slug(a)}__${s}__${t}`;
export const toItem = (p: FixedPair): PairItem => ({ id: p.id, anchor: p.anchorName, sides: [p.sideName], occasion: p.occasion });
export const curatedHash = (pairs: readonly FixedPair[]): string =>
  sha256Hex(pairs.map((p) => `${pairKey(p.anchor, p.side, p.template)}=${p.b}`).join("\n"));

export function anchorFamilies(items: readonly UniverseItem[]): Family[] {
  const out = new Map<string, Family>();
  for (const item of items) {
    const fam = item.parts.includes("anchor") ? mealFamily(item.food.name) : null;
    if (!fam) continue;
    const found = out.get(fam.key);
    if (found) found.members.push(item.entry.id);
    else out.set(fam.key, { key: fam.key, representative: item, members: [item.entry.id] });
  }
  return [...out.values()];
}
export function fixedPairs(items: readonly UniverseItem[] = universeItems()): FixedPair[] {
  const out: FixedPair[] = [];
  for (const fam of anchorFamilies(items)) for (const template of PAIR_TEMPLATES) for (const side of items) {
    if (!side.entry.countable || mealFamily(side.food.name)?.key === fam.key) continue;
    const part = side.parts.find((p): p is SidePart => (TEMPLATE_SIDE_PARTS[template] as readonly string[]).includes(p));
    if (!part) continue;
    const anchor = fam.representative;
    const b = pairScore(anchor.food, side.food, part, template, template === "main" ? "dinner" : template).score;
    out.push({ id: pairId(fam.key, side.entry.id, template), anchor: fam.key, side: side.entry.id, template, part, b,
      anchorName: anchor.food.name, sideName: side.food.name, occasion: PAIR_OCCASIONS[template],
      cuisines: CUISINES.filter((c) => side.entry.tiers[c] !== undefined || anchor.entry.tiers[c] !== undefined) });
  }
  return out;
}
export function platePatterns(pairs: readonly FixedPair[]): PlatePattern[] {
  const out: PlatePattern[] = [];
  for (const key of new Set(pairs.map((p) => `${p.anchor}|${p.template}`))) {
    const [anchor, template] = key.split("|") as [string, TemplateKey];
    const own = pairs.filter((p) => p.anchor === anchor && p.template === template);
    for (const kind of ["usual", "unusual"] as const) {
      const sides = PLATE_PARTS[template].map((part) => [...own.filter((p) => p.part === part)]
        .sort((a, b) => (kind === "usual" ? b.b - a.b : a.b - b.b))[0]).filter((p): p is FixedPair => !!p);
      if (sides.length !== PLATE_PARTS[template].length) continue;
      const names = sides.map((p) => p.sideName);
      if (kind === "unusual" && out.some((pl) => pl.anchorFamily === anchor && pl.template === template
        && pl.sides.join("|") === names.join("|"))) continue;
      out.push({ id: `plate__${slug(anchor)}__${template}__${kind}`, anchor: own[0].anchorName,
        anchorFamily: anchor, sides: names, occasion: PAIR_OCCASIONS[template], template, kind });
    }
  }
  return out;
}
export function holdoutCandidates(pairs: readonly FixedPair[], seed = 18_03): HoldoutPair[] {
  const random = prng(seed), used = new Set<string>(), out: HoldoutPair[] = [];
  for (const cuisine of CUISINES) {
    const pool = shuffle(pairs.filter((p) => p.cuisines.includes(cuisine)), random), chosen: FixedPair[] = [];
    for (const band of BANDS) {
      chosen.push(...pool.filter((p) => band.test(p.b) && !used.has(p.id) && !chosen.includes(p)).slice(0, band.take));
    }
    for (const p of pool) if (chosen.length < HOLDOUT_PER_CUISINE && !used.has(p.id) && !chosen.includes(p)) chosen.push(p);
    for (const p of chosen.slice(0, HOLDOUT_PER_CUISINE)) { used.add(p.id); out.push({ ...p, cuisine }); }
  }
  return out;
}
export function reproducibilitySample(pairs: readonly FixedPair[]): PairItem[] {
  const holdout = holdoutCandidates(pairs);
  return [
    ...CUISINES.flatMap((c) => holdout.filter((p) => p.cuisine === c).slice(0, 4)).map(toItem),
    ...platePatterns(pairs).slice(0, 12).map(({ id, anchor, sides, occasion }) => ({ id, anchor, sides, occasion })),
  ];
}
