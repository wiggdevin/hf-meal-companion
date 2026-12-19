/** FNDDS-to-universe ingredient crosswalk (exact SR id, family parts, loose overlap) and expander. */
import { add } from "@/scripts/priors/artifact-io";
export type UniverseRef = { key: string; ndb: string | null; sr: string; order: number };
export type Ingredient = { code: string; description: string; grams: number };
export type FnddsRelease = { label: string; ingredients: Map<string, Ingredient[]> };
export type Match = { keys: string[]; how: "exact" | "family" | "loose"; depth: number; jaccard: number };
export type Expansion = { shares: Map<string, number>; unmapped: number; drink: number };
export type Leaf = { ingredient: Ingredient; share: number };

const PREP = new RegExp(`^(${[
  "raw|cooked|uncooked|boiled|roasted|broiled|baked|braised|grilled|fried|pan-fried|pan-browned|steamed|stewed|simmered",
  "microwaved|poached|scrambled|hard-boiled|soft-boiled|drained|drained solids|solids and liquids",
  "without salt|with salt|without added salt|with added salt|unprepared|prepared|frozen|canned|fresh|dry heat|moist heat",
  "ready-to-eat|ready-to-serve|commercial|commercially prepared|regular pack|enriched|unenriched|not fortified|fortified",
  "all grades|choice|select|patty|crumbles|boneless|skinless|year round average|grade a|large|medium|small|extra large|jumbo|nfs",
].join("|")})\\b`);
const GENERIC = new Set(["beverage", "snack", "nut", "seed", "fish", "crustacean", "mollusk", "spice", "oil", "cereal",
  "alcoholic beverage", "fast food", "restaurant", "soup", "sauce", "candy", "baby food", "infant formula",
  "vegetable", "fruit", "game meat", "bread", "cheese", "milk"]);
const PROCESSED = /\b(cured|smoked|breaded|battered|sweetened|candied|pickled|syrup|juice|dehydrated|powder|flavou?red)\b/g;
export const LOOSE_JACCARD = 0.35;
export const DRINK = /^(beverages?|water|alcoholic|coffee|tea|soft drink)\b|\bjuice\b/i;

const processing = (s: string): string[] => (s.toLowerCase().match(PROCESSED) ?? []).sort();
const singular = (w: string) => (w.length > 3 && w.endsWith("ies") ? `${w.slice(0, -3)}y`
  : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") ? w.slice(0, -1) : w);
const words = (s: string) => new Set((s.toLowerCase().match(/[a-z0-9%]+/g) ?? []).map(singular));
export const familyParts = (desc: string): string[] => desc.toLowerCase().split(/,\s*/)
  .map((p) => p.replace(/\(.*?\)/g, "").trim().split(/\s+/).map(singular).join(" ")).filter((p) => p && !PREP.test(p));
const sharedLead = (a: readonly string[], b: readonly string[]) => {
  let d = 0;
  while (d < a.length && d < b.length && a[d] === b[d]) d += 1;
  return d;
};
const jaccard = (a: Set<string>, b: Set<string>) => {
  let both = 0;
  for (const w of a) if (b.has(w)) both += 1;
  return both / (a.size + b.size - both || 1);
};
export function createMatcher(universe: readonly UniverseRef[]) {
  const byNdb = new Map<string, UniverseRef[]>();
  for (const ref of universe) if (ref.ndb) byNdb.set(ref.ndb, [...(byNdb.get(ref.ndb) ?? []), ref]);
  const prepared = universe.map((ref) => ({ ref, parts: familyParts(ref.sr), words: words(ref.sr), proc: processing(ref.sr) }));
  const cache = new Map<string, Match | null>();
  return function match(ing: Pick<Ingredient, "code" | "description">): Match | null {
    const key = `${ing.code}|${ing.description}`;
    if (cache.has(key)) return cache.get(key)!;
    const exact = byNdb.get(ing.code);
    let result: Match | null = exact ? { keys: exact.map((r) => r.key), how: "exact", depth: Infinity, jaccard: 1 } : null;
    if (!result) {
      const parts = familyParts(ing.description), own = words(ing.description), proc = processing(ing.description);
      let best: { depth: number; score: number; refs: UniverseRef[] } | null = null;
      for (const item of prepared) {
        const depth = sharedLead(parts, item.parts);
        if (!depth || proc.some((w) => !item.proc.includes(w))) continue;
        const score = jaccard(own, item.words), full = depth >= Math.min(2, item.parts.length);
        if (!full && (GENERIC.has(parts[0]) || score < LOOSE_JACCARD)) continue;
        if (!best || depth > best.depth || (depth === best.depth && score > best.score + 1e-12)) {
          best = { depth, score, refs: [item.ref] };
        } else if (depth === best.depth && Math.abs(score - best.score) <= 1e-12) best.refs.push(item.ref);
      }
      if (best) {
        const p0 = familyParts(best.refs[0].sr), full = best.depth >= Math.min(2, p0.length);
        const same = prepared.filter((i) => i.parts.join("|") === p0.join("|")).map((i) => i.ref);
        const refs = full ? [...new Set([...best.refs, ...same])] : best.refs;
        result = { keys: [...refs].sort((a, b) => a.order - b.order).map((r) => r.key),
          how: full ? "family" : "loose", depth: best.depth, jaccard: best.score };
      }
    }
    cache.set(key, result);
    return result;
  };
}
export function createExpander(releases: readonly FnddsRelease[], match: ReturnType<typeof createMatcher>) {
  const leafCache = new Map<string, Leaf[]>(), shareCache = new Map<string, Expansion>();
  const ingOf = (code: string) => releases.find((r) => r.ingredients.get(code)?.length)?.ingredients.get(code) ?? null;
  function leaves(code: string, seen: ReadonlySet<string>): Leaf[] {
    if (leafCache.has(code)) return leafCache.get(code)!;
    const list = ingOf(code), total = list?.reduce((s, i) => s + Math.max(0, i.grams), 0) ?? 0;
    if (!list || total <= 0 || seen.has(code)) {
      return [{ ingredient: { code, description: `(no ingredients: ${code})`, grams: 0 }, share: 1 }];
    }
    const next = new Set(seen).add(code), out: Leaf[] = [];
    for (const item of list) {
      const share = Math.max(0, item.grams) / total;
      if (!share) continue;
      if (item.code.length === 8 && ingOf(item.code)) {
        for (const l of leaves(item.code, next)) out.push({ ...l, share: share * l.share });
      } else out.push({ ingredient: item, share });
    }
    if (!seen.size) leafCache.set(code, out);
    return out;
  }
  function expand(code: string): Expansion {
    if (shareCache.has(code)) return shareCache.get(code)!;
    const res: Expansion = { shares: new Map(), unmapped: 0, drink: 0 };
    for (const l of leaves(code, new Set())) {
      const m = match(l.ingredient);
      if (!m) { res.unmapped += l.share; if (DRINK.test(l.ingredient.description)) res.drink += l.share; }
      else for (const k of m.keys) add(res.shares, k, l.share);
    }
    shareCache.set(code, res);
    return res;
  }
  return { expand, leaves: (code: string) => leaves(code, new Set()) };
}
