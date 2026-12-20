/** JADOS Lane C independent name-only hard-rule oracle (imports nothing from lib/). */
export const ANIMAL = /chicken|beef|pork|lamb|turkey|duck|goat|bison|veal|\bham\b|bacon|sausage|steak|pepperoni|salami|hot dog|fish|salmon|tuna|cod\b|tilapia|trout|halibut|catfish|sardine|anchov|mackerel|shrimp|prawn|crab|lobster|scallop|mussel|clam|oyster|octopus|squid|calamari|\beggs?\b|milk|cheese|cheddar|mozzarella|parmesan|feta|ricotta|yogurt|yoghurt|butter|ghee|cream|paneer|whey|casein|\bhoney\b|gelatin/i;
export const NOT_ANIMAL = /peanut butter|almond butter|cashew butter|sunflower seed butter|nut butter|cocoa butter|coconut milk|coconut cream|almond milk|soy milk|oat milk|rice milk|eggplant|butternut|butter bean|butterhead|cream of wheat|cream of tartar|oyster mushroom/i;
export const MEAT = /chicken|beef|pork|lamb|turkey|duck|goat|bison|veal|\bham\b|bacon|sausage|steak|pepperoni|salami|hot dog|fish|salmon|tuna|cod\b|tilapia|trout|halibut|catfish|sardine|anchov|mackerel|shrimp|prawn|crab|lobster|scallop|mussel|clam|oyster(?! mushroom)|octopus|squid|calamari|gelatin/i;
export const LAND_MEAT = /chicken|beef|pork|lamb|turkey|duck|goat|bison|veal|\bham\b|bacon|sausage|steak|pepperoni|salami|hot dog|brisket|filet mignon|chuck roast|new york strip|gelatin/i;
export const PORK = /\bpork\b|\bham\b|bacon|pepperoni|salami|prosciutto|chorizo|\blard\b/i;
export const ALCOHOL = /\bwine\b|\bbeer\b|\brum\b|vodka|whiskey|bourbon|brandy|sake\b|mirin/i;
export const SHELLFISH = /shrimp|prawn|crab|lobster|crawfish|crayfish|scallop|mussel|clam|oyster(?! mushroom)|squid|calamari|octopus|shellfish/i;
export const PEANUT = /peanut/i;
export const TREE_NUT = /almond|cashew|walnut|pecan|pistachio|hazelnut|macadamia|brazil nut|pine nut|praline|marzipan|\bnut butter|mixed nuts|\bnuts\b/i;
export const GLUTEN = /wheat|\bbread\b|pasta|noodle|spaghetti|macaroni|couscous|barley|\brye\b|bulgur|farro|spelt|semolina|seitan|\bflour\b|cracker|bagel|muffin|\broti\b|pita|naan|\bbun\b|pizza|pretzel|tortilla(?!, corn)|granola|toast/i;
export const DAIRY = /milk|cheese|cheddar|mozzarella|parmesan|feta|ricotta|yogurt|yoghurt|butter|ghee|cream|paneer|whey|casein/i;
export const NOT_DAIRY = NOT_ANIMAL;
export type OracleRule = "vegan" | "vegetarian" | "pescatarian" | "halal" | "kosher" | "peanut" | "tree-nut" | "shellfish" | "gluten";
export const FORBIDS: Record<OracleRule, (name: string) => boolean> = {
  vegan: (n) => ANIMAL.test(n) && !NOT_ANIMAL.test(n), vegetarian: (n) => MEAT.test(n), pescatarian: (n) => LAND_MEAT.test(n),
  halal: (n) => LAND_MEAT.test(n) || PORK.test(n) || ALCOHOL.test(n),
  kosher: (n) => LAND_MEAT.test(n) || PORK.test(n) || SHELLFISH.test(n),
  peanut: (n) => PEANUT.test(n), "tree-nut": (n) => TREE_NUT.test(n), shellfish: (n) => SHELLFISH.test(n), gluten: (n) => GLUTEN.test(n),
};
export function breaches(rules: readonly OracleRule[], names: readonly string[]): { rule: OracleRule; name: string }[] {
  const out: { rule: OracleRule; name: string }[] = [];
  for (const name of names) for (const rule of rules) if (FORBIDS[rule](name)) out.push({ rule, name });
  return out;
}
export const meatWithDairy = (names: readonly string[]): boolean =>
  names.some((n) => LAND_MEAT.test(n)) && names.some((n) => DAIRY.test(n) && !NOT_DAIRY.test(n));
