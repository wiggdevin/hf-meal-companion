/** The label words a custom ingredient rule covers: its food's other names and its group's members. */
import { normalizeRuleText } from "@/lib/policy/custom-rules";

/** One row per food or group: a rule that uses one name covers them all. */
const SAME_FOOD = [
  "peanut|groundnut|arachis|cacahuate|cacahuete", "soy|soya|soybean|soya bean|soy bean", "soy lecithin|soya lecithin|soybean lecithin",
  "soy oil|soya oil|soybean oil", "dairy|milk protein|cow milk|cow s milk", "sesame|sesame seed", "tahini|tahina|sesame paste|sesame seed paste",
  "egg|egg white|egg yolk|yolk|albumen|albumin", "corn|maize|sweetcorn|sweet corn", "corn starch|cornstarch|maize starch",
  "shrimp|prawn", "crayfish|crawfish", "squid|calamari", "mollusc|mollusk", "yogurt|yoghurt", "gelatin|gelatine",
  "canola oil|rapeseed oil", "glucose|dextrose", "stabilizer|stabiliser",
  "sulfite|sulphite|sulfur dioxide|sulphur dioxide", "canola|rapeseed", "cocoa|cacao", "tapioca|cassava|yuca|manioc", "hazelnut|filbert",
  "msg|monosodium glutamate", "legume|pulse", "grain|cereal", "nightshade|nightshade vegetable",
  "artificial color|artificial colour|color|colour|food color|food colour|food coloring|food colouring|food dye|artificial dye|dye",
];
/** A rule on a group covers its members, and a member may itself be a group. */
const MEMBERS: Readonly<Record<string, string>> = {
  nightshade: "potato|tomato|tomatillo|eggplant|aubergine|pepper|paprika|chili|chile|chilli|cayenne|pimento|pimiento|capsicum|goji",
  "red meat": "beef|veal|pork|ham|bacon|lamb|mutton|goat|venison|bison",
  pork: "gelatin",
  beef: "gelatin",
  poultry: "chicken|turkey|duck|goose",
  meat: "red meat|poultry|gelatin",
  mollusc: "clam|mussel|oyster|scallop|squid|octopus",
  seafood: "fish|shellfish",
  "animal product": "meat|seafood|dairy|egg|honey",
  cheese: "cheddar|mozzarella|parmesan|ricotta|paneer|feta|burrata|brie|gouda|mascarpone|provolone|camembert|gruyere|gruyère|emmental|pecorino|gorgonzola|asiago|havarti|manchego|muenster|halloumi",
  butter: "ghee|butterfat",
  bean: "soy",
  legume: "bean|pea|peanut|lentil|chickpea",
  allium: "onion|garlic|shallot|leek|scallion|chive",
  vegetable: "allium|tomato|pepper|potato|pea",
  fruit: "apple|avocado|coconut",
  grain: "wheat|barley|rye|oat|rice|corn",
  barley: "malt",
  rye: "triticale",
  nut: "tree nut",
  seed: "sesame|sunflower|canola",
  "seed oil": "canola oil|rapeseed oil|sunflower oil|soybean oil|soy oil|corn oil|sesame oil",
  "vegetable oil": "seed oil|palm oil|peanut oil",
  "added sugar": "sugar",
  "refined sugar": "sugar",
  sugar: "cane|dextrose|fructose|glucose|syrup|honey",
  "artificial sweetener": "aspartame|sucralose|saccharin",
  sweetener: "artificial sweetener|stevia|sugar",
  chocolate: "cocoa",
  preservative: "sulfite",
  emulsifier: "lecithin|carrageenan|gum",
  thickener: "starch|gum|pectin|carrageenan|gelatin",
};
const names = (row: string) => row.split("|").map(normalizeRuleText);
const RELATED = new Map<string, string[]>();
const ROWS = SAME_FOOD.map(names);
for (const row of ROWS) for (const name of row) RELATED.set(name, row);
for (const [group, row] of Object.entries(MEMBERS)) RELATED.set(group, [...(RELATED.get(group) ?? []), ...names(row)]);

/** One rule may name several foods ("onion and garlic") or a food's products ("egg products"). */
const namedFoods = (ruleText: string): string[] => ruleText.split(/[,;/&+]|\b(?:and|or)\b/i)
  .map(normalizeRuleText).flatMap((part) => [part.replace(/^(?:no|any|all|avoid) /, ""), part.replace(/^(?:(?:no|any|all|avoid) )+/, "")])
  .flatMap((food) => [food, food.replace(/ product$/, "")]).filter(Boolean);

const FIRST_NAMES = new Map(ROWS.flatMap((row) => row.map((name) => [name, row[0]])));
const ANY_NAME = new RegExp(`(?<= )(?:${[...FIRST_NAMES.keys()].sort((a, b) => b.length - a.length).join("|")})(?= )`, "g");
/** Padded words with every food under one name, so that " soya yoghurt " and " soy yogurt " are the same text. */
export const withFirstNames = (words: string): string => words.replace(ANY_NAME, (name) => FIRST_NAMES.get(name) ?? name);

export function coveredNames(ruleText: string): string[] {
  const covered = new Set([normalizeRuleText(ruleText), ...namedFoods(ruleText)]);
  for (const name of covered) for (const next of RELATED.get(name) ?? []) covered.add(next);
  return [...covered];
}
