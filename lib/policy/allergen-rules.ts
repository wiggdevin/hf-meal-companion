/** Built-in allergen keyword rules, aliases, and fallback plural forms for custom allergens. */
import type { Facet } from "@/lib/foods/facet-vocabulary";

export type AllergenRule = {
  label: string;
  major: boolean;
  keywords: readonly string[];
  facets: readonly Facet[];
  exclusions?: readonly string[];
};
const list = (s: string) => s.split("|");
/** Gluten that a label ties to a grain other than wheat: "corn gluten", "barley (gluten)", "gluten (rye)". */
const OTHER_GLUTENS = list("barley|rye|oat|oats|corn|maize|rice")
  .flatMap((grain) => [`${grain} gluten`, `${grain} (gluten)`, `gluten (${grain})`, `gluten from ${grain}`]);
export const ALLERGEN_RULES: Readonly<Record<string, AllergenRule>> = {
  dairy: {
    label: "dairy", major: true, facets: ["contains_dairy"],
    keywords: list("dairy|milk|milks|cheese|cheeses|butter|buttermilk|cream|whey|casein|caseinate|caseinates|butterfat|yogurt|yoghurt|lactose|ghee|kefir|curd|curds|lactalbumin|lactoglobulin|paneer|ricotta|mozzarella|parmesan|cheddar|milkfat|feta|burrata|brie|gouda|mascarpone"),
    exclusions: list("cocoa butter|cacao butter|shea butter|peanut butter|nut butter|almond butter|cashew butter|seed butter|sesame butter|apple butter|cream of tartar|coconut milk|coconut cream|almond milk|oat milk|soy milk|soya milk|rice milk|cashew milk|milk thistle|butternut|cream of wheat|cream of rice"),
  },
  egg: { label: "egg", major: true, facets: ["contains_egg"], keywords: list("egg|eggs|albumen|albumin|ovalbumin|lysozyme|mayonnaise|meringue|yolk|yolks") },
  soy: { label: "soy", major: true, facets: ["contains_soy"], keywords: list("soy|soya|soybean|soybeans|tofu|edamame|tempeh|miso|tamari|shoyu|soymilk") },
  peanut: { label: "peanut", major: true, facets: ["contains_peanut"], keywords: list("peanut|peanuts|groundnut|groundnuts|arachis|cacahuate|cacahuates|cacahuete|cacahuetes") },
  "tree-nut": {
    label: "tree nuts", major: true, facets: ["contains_tree_nut"],
    keywords: list("almond|almonds|cashew|cashews|walnut|walnuts|pecan|pecans|pistachio|pistachios|hazelnut|hazelnuts|macadamia|macadamias|brazil nut|brazil nuts|pine nut|pine nuts|praline|marzipan|nut|nuts|filbert|filberts|chestnut|chestnuts|almondmilk"),
    exclusions: list("nutmeg|butternut|coconut|doughnut|donut|peanut|peanuts|nut-free|tiger nut|tiger nuts|water chestnut|water chestnuts"),
  },
  fish: {
    label: "fish", major: true, facets: ["fish_seafood"],
    keywords: list("fish|anchovy|anchovies|salmon|tuna|cod|haddock|pollock|tilapia|sardine|sardines|mackerel|trout|halibut|bass|herring|catfish|swordfish|snapper|flounder|sole|worcestershire"),
  },
  sesame: { label: "sesame", major: true, facets: ["contains_sesame"], keywords: list("sesame|tahini|tahina|benne|gingelly") },
  // The bare word "gluten" on a label cannot rule wheat out: the dietary map's wheat entry falls back
  // to contains_gluten. A `gluten` tag does not count: lib/catalog/off-map.ts gives it to barley and rye too.
  wheat: {
    label: "wheat", major: true, facets: [],
    keywords: list("wheat|gluten|spelt|semolina|durum|farina|farro|couscous|seitan|bulgur|kamut|einkorn|emmer|triticale|wholewheat|breadcrumb|breadcrumbs"),
    exclusions: [...list("gluten-free|gluten free|no gluten|not contain gluten|free from gluten|without gluten"), ...OTHER_GLUTENS],
  },
  gluten: {
    label: "gluten", major: false, facets: ["contains_gluten"],
    keywords: list("gluten|wheat|barley|rye|spelt|malt|semolina|durum|farina|farro|couscous|seitan|bulgur|kamut|einkorn|emmer|triticale|malted|wholewheat|breadcrumb|breadcrumbs"),
    exclusions: ["gluten-free", "gluten free"],
  },
  shellfish: {
    label: "shellfish", major: false, facets: ["shellfish"],
    keywords: list("shellfish|crustacean|crustaceans|shrimp|shrimps|prawn|prawns|crab|crabs|lobster|lobsters|crayfish|crawfish|langoustine|mussel|mussels|clam|clams|oyster|oysters|scallop|scallops|squid|calamari|octopus|krill|crabmeat"),
  },
  // No facet escalation: combined shellfish facet cannot distinguish molluscs from crustaceans.
  // The bare class word on a label cannot rule crustaceans out, as the `shellfish` tag cannot (A026).
  crustacean: {
    label: "crustacean shellfish", major: true, facets: [],
    keywords: list("crustacean|crustaceans|shellfish|shrimp|shrimps|prawn|prawns|crab|crabs|lobster|lobsters|crayfish|crawfish|langoustine|krill|crabmeat"),
    exclusions: list("molluscan shellfish|shellfish-free"),
  },
};
const ALIASES: Readonly<Record<string, string>> = {
  milk: "dairy", lactose: "dairy", casein: "dairy", whey: "dairy", eggs: "egg", soya: "soy",
  soybean: "soy", soybeans: "soy", peanuts: "peanut", "tree nuts": "tree-nut", "tree nut": "tree-nut",
  tree_nut: "tree-nut", nuts: "tree-nut", "sesame-seeds": "sesame",
  "crustacean shellfish": "crustacean", crustaceans: "shellfish", molluscs: "shellfish",
};
export const allergenKey = (name: string): string => {
  const key = name.toLowerCase().trim();
  return ALIASES[key] ?? key;
};
export const isBuiltInAllergen = (key: string): boolean =>
  Object.prototype.hasOwnProperty.call(ALLERGEN_RULES, key);
function nameForms(key: string): string[] {
  const forms = new Set([key]);
  if (/[^aeiou]y$/.test(key)) forms.add(`${key.slice(0, -1)}ies`);
  if (/(?:s|x|z|ch|sh|o)$/.test(key)) forms.add(`${key}es`);
  if (!key.endsWith("s")) forms.add(`${key}s`);
  if (key.endsWith("ies")) forms.add(`${key.slice(0, -3)}y`);
  if (/(?:ses|xes|zes|ches|shes|oes)$/.test(key)) forms.add(key.slice(0, -2));
  if (key.endsWith("s") && !key.endsWith("ss")) forms.add(key.slice(0, -1));
  return [...forms];
}

export function allergenRule(name: string): AllergenRule {
  const key = allergenKey(name);
  return isBuiltInAllergen(key) ? ALLERGEN_RULES[key] : { label: key, major: false, keywords: nameForms(key), facets: [] };
}
export const EVIDENCE_KEYS = Object.keys(ALLERGEN_RULES);
