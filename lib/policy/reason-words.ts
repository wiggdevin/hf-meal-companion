/** Single formatter turning policy reason codes into user-facing wording. */
const FACET_PREDICATE: Record<string, string> = {
  meat: "contains meat", pork: "contains pork", beef: "contains beef",
  fish_seafood: "contains fish or seafood", animal_product: "contains animal products",
  alcohol: "contains alcohol", contains_dairy: "contains dairy",
  high_fodmap_fruit: "contains a high FODMAP fruit",
};
const FACET_LABEL: Record<string, string> = {
  meat: "Meat", pork: "Contains pork", beef: "Contains beef",
  fish_seafood: "Fish or seafood", animal_product: "Animal product",
  alcohol: "Contains alcohol", contains_dairy: "Contains dairy",
  high_fodmap_fruit: "High FODMAP fruit",
};
const CUSTOM = "rule:custom_ingredient:";
const words = (code: string) => code.replace(/_/g, " ");
const facetKey = (code: string) =>
  code.startsWith("facet:") ? code.slice(6) : code.startsWith("rule:") && !code.startsWith(CUSTOM) ? code.slice(5) : null;
export const facetPredicate = (facet: string): string | null => FACET_PREDICATE[facet] ?? null;
export function reasonFragment(reason: string | null | undefined): string {
  const code = reason ?? "";
  if (code.startsWith("allergen:")) return `has ${words(code.slice(9))}, which your rules exclude.`;
  if (code === "avoid_list") return "is on your Avoid list.";
  if (code.startsWith("category:")) return `is in a category your rules exclude (${words(code.slice(9))}).`;
  if (code.startsWith(CUSTOM)) return `matches your rule against ${code.slice(CUSTOM.length)}.`;
  const facet = facetKey(code);
  if (facet !== null) return FACET_PREDICATE[facet] ? `${FACET_PREDICATE[facet]}, which your rules exclude.` : "does not fit your food rules.";
  return "is excluded by your food rules.";
}

export function reasonLabel(reason: string | null | undefined, fallback = "Off your rules"): string {
  const code = reason ?? "";
  if (code.startsWith("allergen:")) return `Contains ${words(code.slice(9))}`;
  if (code === "avoid_list") return "On your avoid list";
  if (code.startsWith("category:")) return `On your avoid list: ${words(code.slice(9))}`;
  if (code.startsWith(CUSTOM)) return `Your rule: ${code.slice(CUSTOM.length)}`;
  const facet = facetKey(code);
  return facet !== null ? FACET_LABEL[facet] ?? fallback : fallback;
}

const FLAG_WORDS: Record<string, string> = { avoid_list: "your Avoid list", fish_seafood: "fish or seafood", animal_product: "animal products" };
/** Words for stored off-plan flags, which carry no `allergen:` or `rule:` prefix. */
export const flagWords = (flags: readonly string[]): string =>
  [...new Set(flags.map((flag) => { const key = flag.replace(/^contains_/, ""); return FLAG_WORDS[key] ?? words(key); }))].join(", ");
