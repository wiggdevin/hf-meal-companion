// Phase 18 W2b safety suite: D4 admission, 500 random rule profiles, independent text oracle, Avoid families.
import { describe, expect, it } from "vitest";
import { baseFoodName } from "@/lib/foods/base-name";
import { ALLERGEN_KEYS, deriveItem, universePolicyEvidence, type UniverseItem } from "@/lib/foods/universe/derive";
import { UNIVERSE } from "@/lib/foods/universe/manifest";
import { admissionEvidence, admittedGraph, admitUniverse, avoidFamilies, rankAdmitted,
  type AdmissionRules, type GraphEdge } from "@/lib/foods/world/admission";
import { usableForGeneration } from "@/lib/meals/pool";
import { ALLERGEN_RULES } from "@/lib/policy/allergens";
import { EMPTY_PROFILE, evaluatePolicy } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { ruleId } from "@/lib/policy/profiles/types";
import { PREFERENCE_FLAGS } from "@/lib/profile/onboarding-state";
import { rng } from "./_helpers";
const ITEMS = UNIVERSE.map(deriveItem).filter((it): it is UniverseItem => it !== null);
const ASOF = new Date("2026-10-05T12:00:00Z");
const EVIDENCE = new Map(ITEMS.map((it) => [it.entry.id, admissionEvidence(it)]));
const CATEGORIES = ["raw_cruciferous", "raw_leafy_greens", "onion_garlic", "beans", "simple_sugars"];
const INGREDIENT_WORDS = ["garlic", "rice", "chicken", "milk", "tomato", "wheat", "pork", "corn", "egg", "beef"];
const HARD_FACETS = ["pork", "alcohol", "food_named:rice", "food_named:salmon", "contains_allergen:sesame",
  "high_sodium", "beef", "shellfish"];
const some = <T,>(r: () => number, pool: readonly T[], max: number): T[] => {
  const n = Math.floor(r() * (max + 1)), out = new Set<T>();
  while (out.size < Math.min(n, pool.length)) out.add(pool[Math.floor(r() * pool.length)]);
  return [...out];
};
function randomRules(seed: number): AdmissionRules {
  const r = rng(seed), fams = some(r, ITEMS, 3).map((it) => (r() < 0.5 ? it.row.name : it.row.sr));
  return { preferenceFlags: some(r, PREFERENCE_FLAGS, 3) as PolicyPreferenceFlag[], avoidFamilies: avoidFamilies(fams),
    profile: { ...EMPTY_PROFILE, avoid_allergens: some(r, Object.keys(ALLERGEN_RULES), 3),
      banned_categories: some(r, CATEGORIES, 3),
      custom_rules: some(r, INGREDIENT_WORDS, 2).map((text, i) => ({ id: `r${i}`, kind: "ingredient" as const, text })),
      profileRules: { asOf: ASOF, items: some(r, HARD_FACETS, 2).map((facet) => ({ id: ruleId("random", facet),
        profileId: "random", facet, strength: "never", hardBasis: r() < 0.5 ? "religious" : "user_rule",
        evidenceStrength: null, confirmation: "confirmed", expiresAt: null })) } } };
}
function oracleAllows(rules: AdmissionRules, item: UniverseItem): boolean {
  if ([item.row.name, item.row.sr].some((n) => rules.avoidFamilies.has(baseFoodName(n)))) return false;
  const v = evaluatePolicy(rules.profile, { ...EVIDENCE.get(item.entry.id)!,
    preferenceFlags: rules.preferenceFlags, profileRules: rules.profile.profileRules });
  return v.verdict === "allowed" && rules.profile.avoid_allergens
    .flatMap((k) => (k === "shellfish" ? [k, "crustacean"] : [k])).every((k) => item.allergens[k] === "clear");
}
const ANIMAL = /chicken|beef|pork|lamb|turkey|duck|goat|bison|veal|ham|bacon|sausage|steak|fish|salmon|tuna|cod|tilapia|trout|halibut|catfish|sardine|anchov|mackerel|shrimp|prawn|crab|lobster|scallop|mussel|clam|oyster|octopus|squid|egg|milk|cheese|yogurt|butter|ghee|cream|paneer|whey|\bhoney\b/i;
const MEAT = /chicken|beef|pork|lamb|turkey|duck|goat|bison|veal|ham|bacon|sausage|steak|fish|salmon|tuna|cod|tilapia|trout|halibut|catfish|sardine|anchov|mackerel|shrimp|prawn|crab|lobster|scallop|mussel|clam|oyster|octopus|squid/i;
const NOT_ANIMAL = /peanut butter|almond butter|cashew butter|sunflower seed butter|nut butter|coconut milk|almond milk|soy milk|oat milk|rice milk|eggplant|butternut|butter bean|cream of wheat/i;
const LAND_MEAT = /chicken|beef|pork|lamb|turkey|duck|goat|bison|veal|\bham\b|bacon|sausage|steak|brisket|filet mignon|chuck roast|new york strip/i;
const PORK = /\bpork\b|\bham\b|bacon/i, BEEF = /\bbeef\b|steak|brisket|filet mignon|chuck roast|new york strip/i;
const CRUSTACEAN = /shrimp|prawn|crab|lobster|crustacean/i, RAW = /\braw\b/i;
const CAT_W: Record<string, (t: string) => boolean> = {
  onion_garlic: (t) => /\b(onions?|garlic|leeks?|shallots?|scallions?)\b/i.test(t),
  beans: (t) => !/sprout|refried/i.test(t) && /\b(black|pinto|kidney|white|navy|fava|adzuki|mung|lima) beans?\b|\blentils?\b|\bchickpeas?\b|\bsplit peas?\b|black-eyed peas?|\bdal\b|edamame/i.test(t),
  raw_cruciferous: (t) => RAW.test(t) && /broccoli|cauliflower|cabbage|kale|radish|arugula|watercress/i.test(t),
  raw_leafy_greens: (t) => RAW.test(t) && /spinach|lettuce|romaine|arugula|watercress/i.test(t),
  simple_sugars: (t) => /\b(sugar|honey|syrup|molasses|candy|jam)\b/i.test(t),
};
const FLAG_W: Partial<Record<PolicyPreferenceFlag, (t: string) => boolean>> = {
  vegan: (t) => ANIMAL.test(t) && !NOT_ANIMAL.test(t), vegetarian: (t) => MEAT.test(t), pescatarian: (t) => LAND_MEAT.test(t),
  no_pork: (t) => PORK.test(t), no_beef: (t) => BEEF.test(t), no_shellfish: (t) => CRUSTACEAN.test(t),
  no_eggs: (t) => /\beggs?\b/i.test(t), no_soy: (t) => /\bsoy|tofu|tempeh|edamame|\bmiso\b/i.test(t),
  no_peanuts: (t) => /peanut/i.test(t), halal: (t) => PORK.test(t), kosher: (t) => PORK.test(t) || CRUSTACEAN.test(t),
};
const FACET_W: Record<string, (t: string) => boolean> = {
  pork: (t) => PORK.test(t), beef: (t) => BEEF.test(t), shellfish: (t) => CRUSTACEAN.test(t),
  alcohol: (t) => /\b(wine|beer|vodka|rum|whiske?y|liquor|sake)\b/i.test(t), "food_named:rice": (t) => /\brice\b/i.test(t),
  "food_named:salmon": (t) => /salmon/i.test(t), "contains_allergen:sesame": (t) => /sesame|tahini/i.test(t),
};
function textBlock(rules: AdmissionRules, item: UniverseItem): string | null {
  const t = `${item.row.name} | ${item.row.sr}`;
  for (const r of rules.profile.custom_rules ?? []) if (new RegExp(`\\b${r.text}s?\\b`, "i").test(t)) return `custom:${r.text}`;
  for (const k of rules.profile.banned_categories) if (CAT_W[k]?.(t)) return `category:${k}`;
  for (const f of rules.preferenceFlags) if (FLAG_W[f]?.(t)) return `flag:${f}`;
  for (const r of rules.profile.profileRules?.items ?? []) if (FACET_W[r.facet]?.(t)) return `facet:${r.facet}`;
  return null;
}
function arbitraryOutputs(seed: number): { scores: Record<string, number>; edges: GraphEdge[] } {
  const r = rng(seed ^ 0x5bd1e995);
  return { scores: Object.fromEntries(ITEMS.map((it) => [it.entry.id, r() < 0.05 ? Number.NaN : r() * 10 - 5])),
    edges: Array.from({ length: 400 }, () => ({ from: ITEMS[Math.floor(r() * ITEMS.length)].entry.id,
      to: ITEMS[Math.floor(r() * ITEMS.length)].entry.id, weight: r() })) };
}
describe("open-world admission safety (W2b acceptances 1 & 2)", () => {
  it("500 random rule profiles and arbitrary scores admit zero non-allowed foods", () => {
    const byId = new Map(ITEMS.map((it) => [it.entry.id, it]));
    let admittedTotal = 0, excludedTotal = 0, textNamed = 0;
    for (let seed = 1; seed <= 500; seed += 1) {
      const rules = randomRules(seed), { admitted, excluded } = admitUniverse(ITEMS, rules);
      expect([seed, admitted.filter((id) => !oracleAllows(rules, byId.get(id)!) || !usableForGeneration(byId.get(id)!.food)),
        admitted.flatMap((id) => { const w = textBlock(rules, byId.get(id)!); return w ? [`${id} (${w})`] : []; }),
        admitted.length + excluded.length]).toEqual([seed, [], [], ITEMS.length]);
      textNamed += ITEMS.filter((it) => textBlock(rules, it) !== null).length;
      const { scores, edges } = arbitraryOutputs(seed), set = new Set(admitted), ranked = rankAdmitted(admitted, scores);
      expect([ranked.length === admitted.length && ranked.every((id) => set.has(id)),
        admittedGraph(edges, set).every((e) => set.has(e.from) && set.has(e.to))]).toEqual([true, true]);
      admittedTotal += admitted.length; excludedTotal += excluded.length;
    }
    expect([admittedTotal > 2_000, excludedTotal > 100_000, textNamed > 5_000]).toEqual([true, true, true]);
    const first = admitUniverse(ITEMS, randomRules(7)).admitted;
    for (let s = 1; s <= 5; s += 1) expect(rankAdmitted(first, arbitraryOutputs(s).scores).sort()).toEqual([...first].sort());
  }, 120_000);
  it("checks tag inputs, no-rules admission, allergens, diet flags, Avoid families, and graph reach", () => {
    for (const it of ITEMS) {
      const states = ALLERGEN_KEYS.map((k) => it.allergens[k]);
      const { perAllergenEvidence, allergenTags, ...rest } = admissionEvidence(it);
      expect([it.entry.id, allergenTags, perAllergenEvidence, { ...rest, allergenTags: null }]).toEqual([it.entry.id,
        states.includes("unknown") ? null : ALLERGEN_KEYS.filter((k) => it.allergens[k] === "listed"),
        true, universePolicyEvidence(it)]);
    }
    const empty: AdmissionRules = { profile: EMPTY_PROFILE, preferenceFlags: [], avoidFamilies: new Set() };
    expect([admitUniverse(ITEMS, empty).admitted, ITEMS.some((it) => ALLERGEN_KEYS.some((k) => it.allergens[k] === "unknown"))])
      .toEqual([ITEMS.filter((it) => usableForGeneration(it.food)).map((it) => it.entry.id).sort(), true]);
    for (const k of ALLERGEN_KEYS) {
      const adm = new Set(admitUniverse(ITEMS, { ...empty, profile: { ...EMPTY_PROFILE, avoid_allergens: [k] } }).admitted);
      const keys = k === "shellfish" ? [k, "crustacean"] : [k];
      for (const it of ITEMS.filter((r) => adm.has(r.entry.id))) for (const av of keys) {
        expect([k, it.entry.id, it.allergens[av]]).toEqual([k, it.entry.id, "clear"]);
      }
    }
    for (const [flag, w] of [["vegan", ANIMAL], ["vegetarian", MEAT]] as const) {
      const adm = new Set(admitUniverse(ITEMS, { ...empty, preferenceFlags: [flag] }).admitted);
      expect([flag, adm.size > 20, ITEMS.filter((it) => adm.has(it.entry.id) && w.test(it.row.name)
        && !NOT_ANIMAL.test(it.row.name)).map((it) => it.entry.id)]).toEqual([flag, true, []]);
    }
    expect([admitUniverse(ITEMS, { ...empty, avoidFamilies: avoidFamilies(["Salmon"]) }).admitted
      .filter((id) => id.includes("salmon")), ITEMS.some((it) => it.entry.id === "canned-salmon-pink")]).toEqual([[], true]);
    const fams = [...new Set(ITEMS.map((it) => baseFoodName(it.row.name)))]
      .filter((k) => ITEMS.filter((it) => baseFoodName(it.row.name) === k).length > 1);
    expect(fams.length).toBeGreaterThan(0);
    for (const fam of fams) {
      const members = ITEMS.filter((it) => baseFoodName(it.row.name) === fam);
      for (const m of members) { const { admitted } = admitUniverse(ITEMS, { ...empty,
        avoidFamilies: avoidFamilies([`${m.row.name}, as marked`]) });
        expect(members.filter((it) => admitted.includes(it.entry.id))).toEqual([]); }
    }
    const fam = fams[0], adm = new Set(admitUniverse(ITEMS, { ...empty, avoidFamilies: new Set([fam]) }).admitted);
    const memIds = ITEMS.filter((it) => baseFoodName(it.row.name) === fam).map((it) => it.entry.id);
    const graph = admittedGraph([...arbitraryOutputs(11).edges, ...memIds.flatMap((id) => [...adm].slice(0, 5)
      .flatMap((from) => [{ from, to: id, weight: 1 }, { from: id, to: from, weight: 1 }]))], adm);
    const seen = new Set<string>([...adm].slice(0, 1));
    for (let ch = true; ch;) { ch = false; for (const e of graph) {
      if (seen.has(e.from) && !seen.has(e.to)) { seen.add(e.to); ch = true; } } }
    expect([memIds.filter((id) => seen.has(id)), graph.some((e) => memIds.includes(e.from) || memIds.includes(e.to))])
      .toEqual([[], false]);
  });
});
