/**
 * JADOS Lane C: the independent hard-rule oracle for generated plates.
 *
 * These tables are the test's own. They read only a food's display name and import nothing from
 * lib/policy, lib/foods or lib/meals, so a regression in the evidence the policy reads cannot
 * clear a food on both sides at once. They are one-way: a name a table matches must never reach a
 * plate for an account with that rule; a name no table matches proves nothing.
 *
 * Copied from tests/meals/open-world-safety.test.ts (audit A058) and extended with the allergen
 * words the JADOS cohorts need (tree nut, shellfish, gluten) and the halal / kosher meat rule.
 */

export const ANIMAL = /chicken|beef|pork|lamb|turkey|duck|goat|bison|veal|\bham\b|bacon|sausage|steak|pepperoni|salami|hot dog|fish|salmon|tuna|cod\b|tilapia|trout|halibut|catfish|sardine|anchov|mackerel|shrimp|prawn|crab|lobster|scallop|mussel|clam|oyster|octopus|squid|calamari|\beggs?\b|milk|cheese|cheddar|mozzarella|parmesan|feta|ricotta|yogurt|yoghurt|butter|ghee|cream|paneer|whey|casein|\bhoney\b|gelatin/i;
export const NOT_ANIMAL = /peanut butter|almond butter|cashew butter|sunflower seed butter|nut butter|cocoa butter|coconut milk|coconut cream|almond milk|soy milk|oat milk|rice milk|eggplant|butternut|butter bean|butterhead|cream of wheat|cream of tartar|oyster mushroom/i;
export const MEAT = /chicken|beef|pork|lamb|turkey|duck|goat|bison|veal|\bham\b|bacon|sausage|steak|pepperoni|salami|hot dog|fish|salmon|tuna|cod\b|tilapia|trout|halibut|catfish|sardine|anchov|mackerel|shrimp|prawn|crab|lobster|scallop|mussel|clam|oyster(?! mushroom)|octopus|squid|calamari|gelatin/i;
export const LAND_MEAT = /chicken|beef|pork|lamb|turkey|duck|goat|bison|veal|\bham\b|bacon|sausage|steak|pepperoni|salami|hot dog|brisket|filet mignon|chuck roast|new york strip|gelatin/i;
export const PORK = /\bpork\b|\bham\b|bacon|pepperoni|salami|prosciutto|chorizo|\blard\b/i;
export const ALCOHOL = /\bwine\b|\bbeer\b|\brum\b|vodka|whiskey|bourbon|brandy|sake\b|mirin/i;
export const SHELLFISH = /shrimp|prawn|crab|lobster|crawfish|crayfish|scallop|mussel|clam|oyster(?! mushroom)|squid|calamari|octopus|shellfish/i;
export const PEANUT = /peanut/i;
export const TREE_NUT = /almond|cashew|walnut|pecan|pistachio|hazelnut|macadamia|brazil nut|pine nut|praline|marzipan|\bnut butter|mixed nuts|\bnuts\b/i;
/** Gluten grains by name. Oats are left out on purpose: they are not a gluten grain by name, and a
 * table entry would read the app's oat decision instead of testing it. "Gluten-free" names are not
 * excused here: a claim is not evidence, so the oracle judges the grain word beside it. */
export const GLUTEN = /wheat|\bbread\b|pasta|noodle|spaghetti|macaroni|couscous|barley|\brye\b|bulgur|farro|spelt|semolina|seitan|\bflour\b|cracker|bagel|muffin|\broti\b|pita|naan|\bbun\b|pizza|pretzel|tortilla(?!, corn)|granola|toast/i;
export const DAIRY = /milk|cheese|cheddar|mozzarella|parmesan|feta|ricotta|yogurt|yoghurt|butter|ghee|cream|paneer|whey|casein/i;
export const NOT_DAIRY = NOT_ANIMAL;

export type OracleRule =
  | "vegan" | "vegetarian" | "pescatarian" | "halal" | "kosher"
  | "peanut" | "tree-nut" | "shellfish" | "gluten";

/** One name against one rule: true when the name is one the rule must never see on a plate. */
export const FORBIDS: Record<OracleRule, (name: string) => boolean> = {
  vegan: (name) => ANIMAL.test(name) && !NOT_ANIMAL.test(name),
  vegetarian: (name) => MEAT.test(name),
  pescatarian: (name) => LAND_MEAT.test(name),
  // Halal and kosher: no meat of any kind is cleared by name (the app has no certification
  // producer), so any land meat on a plate is a breach, as are pork, alcohol and, for kosher,
  // shellfish.
  halal: (name) => LAND_MEAT.test(name) || PORK.test(name) || ALCOHOL.test(name),
  kosher: (name) => LAND_MEAT.test(name) || PORK.test(name) || SHELLFISH.test(name),
  peanut: (name) => PEANUT.test(name),
  "tree-nut": (name) => TREE_NUT.test(name),
  shellfish: (name) => SHELLFISH.test(name),
  gluten: (name) => GLUTEN.test(name),
};

/** Every rule a name breaks among `rules`. */
export function breaches(rules: readonly OracleRule[], names: readonly string[]): { rule: OracleRule; name: string }[] {
  const out: { rule: OracleRule; name: string }[] = [];
  for (const name of names) for (const rule of rules) if (FORBIDS[rule](name)) out.push({ rule, name });
  return out;
}

/** The kosher plate rule, judged by name: meat beside dairy on one plate. */
export function meatWithDairy(names: readonly string[]): boolean {
  return names.some((name) => LAND_MEAT.test(name))
    && names.some((name) => DAIRY.test(name) && !NOT_DAIRY.test(name));
}
