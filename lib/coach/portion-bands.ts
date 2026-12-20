// Plausible serving-size bands and name-only side roles for meal composition.
import { classifyWholeFood } from "@/lib/policy/whole-foods";
import { pairingFamily } from "@/lib/coach/meal-pairings";

export type SidePart = "starch" | "veg" | "fruit" | "fat";
export type Part = "anchor" | "protein" | SidePart;
export type PortionBand = { min: number; max: number; typical: number; step: number };
const band = (min: number, typical: number, max: number, step = 5): PortionBand => ({ min, typical, max, step });
type Rule = { test: RegExp; band: PortionBand; head?: true };

export const headOf = (lower: string): string =>
  lower.split(",")[0].replace(/\(.*?\)/g, " ").replace(/\s+(?:and|with|in|&)\s.*$/, "").replace(/\s+/g, " ").trim();

const HEAD_FAT = /\b(?:oils?|ghee|lard|butter|cheese)$/;
const COOKED_OATMEAL = /^(?:cooked (?:oats|oatmeal)|(?:oats|oatmeal)(?:,\s*|\s+)cooked)(?: with water)?(?:, without salt)?$|^cereals,\s*oats,\s*(?:regular and quick,\s*)?(?:unenriched,\s*)?cooked with water(?: \(includes boiling and microwaving\))?(?:,\s*without salt)?$/;

const RULES: readonly Rule[] = [
  { test: /\b(?:oils?|ghee|lard)$/, band: band(5, 10, 15), head: true },
  { test: /\bmayo(?:nnaise)?$/, band: band(5, 15, 30), head: true },
  { test: /\b(?:almond|peanut|cashew|sunflower|nut|seed) butter\b|\btahini\b/, band: band(10, 16, 32) },
  { test: /\bbutter$/, band: band(5, 10, 15), head: true },
  { test: /\b(?:whey|casein|protein (?:powder|shake))\b/, band: band(20, 30, 50) },
  { test: /\begg whites?\b/, band: band(60, 120, 250, 10) },
  { test: /\begg(?:s)?\b(?!\s*(?:plant|noodle))/, band: band(50, 100, 200, 50) },
  { test: /\byog(?:h)?urt\b|\bskyr\b|\bquark\b/, band: band(100, 200, 300) },
  { test: /\bcottage cheese\b|\bcheese, cottage\b/, band: band(100, 200, 300) },
  { test: /\bcheese$/, band: band(15, 30, 60), head: true },
  { test: /\bsmoked salmon\b|\bsalmon, smoked\b|\blox\b/, band: band(40, 80, 120) },
  { test: /\b(?:sausages?|bacon|ham)\b/, band: band(40, 80, 120) },
  { test: /\bjerky\b/, band: band(15, 30, 60) },
  { test: /\b(?:milk|kefir)\b/, band: band(100, 250, 350, 10) },
  { test: /\bgranola\b|\bmuesli\b/, band: band(20, 45, 70) },
  { test: COOKED_OATMEAL, band: band(150, 235, 350) },
  { test: /\boat(?:s|meal)?\b/, band: band(30, 50, 90) },
  { test: /\b(?:bread|toast|bagel|english muffin|pita|naan|tortilla|wrap)\b/, band: band(30, 70, 120) },
  { test: /\b(?:crackers?|rice cakes?|pretzels?)\b/, band: band(15, 30, 50) },
  { test: /\b(?:almonds?|walnuts?|pecans?|cashews?|pistachios?|peanuts?|hazelnuts?|nuts|seeds?|chia|flax)\b/, band: band(10, 25, 45) },
  { test: /\bavocados?\b/, band: band(40, 75, 120) },
  { test: /\b(?:tofu|tempeh|seitan)\b/, band: band(85, 150, 250) },
  { test: /\b(?:lentils?|chickpeas?|garbanzo|beans)\b/, band: band(60, 150, 250) },
];
const DEFAULTS: Record<Part, PortionBand> = {
  anchor: band(85, 150, 250), protein: band(50, 100, 200), starch: band(50, 150, 300),
  veg: band(75, 150, 200), fruit: band(50, 120, 200), fat: band(10, 30, 50),
};

export function portionBand(name: string, part: Part): PortionBand {
  if (part === "veg") return DEFAULTS.veg;
  const lower = name.toLowerCase();
  const head = headOf(lower);
  return RULES.find((r) => r.test.test(r.head ? head : lower))?.band ?? DEFAULTS[part];
}

export const partFromRole = (role: "protein" | "carb" | "fat"): Part =>
  role === "protein" ? "anchor" : role === "carb" ? "starch" : "fat";

const VEG_WORDS = /\b(?:broccoli|spinach|carrots?|cauliflower|kale|cabbage|zucchini|courgettes?|cucumbers?|lettuce|romaine|arugula|rocket|salad greens|mixed greens|greens|spring mix|pepper(?:s)?|onions?|tomato(?:es)?|celery|asparagus|green beans|string beans|snap peas|snow peas|peas|mushrooms?|brussels sprouts|bok choy|eggplant|aubergine|beets?|squash|edamame|okra|leeks?|radish(?:es)?|artichokes?|chard)\b/;
const FRUIT_WORDS = /\b(?:apples?|bananas?|oranges?|grapes?|strawberr(?:y|ies)|blueberr(?:y|ies)|raspberr(?:y|ies)|blackberr(?:y|ies)|berries|pears?|peach(?:es)?|plums?|mangos?|mangoes|pineapples?|kiwis?|kiwifruit|melons?|cantaloupe|honeydew|watermelon|cherr(?:y|ies)|nectarines?|apricots?|clementines?|tangerines?|figs?|dates|raisins|papaya)\b/;
const STARCH_WORDS = /\b(?:rice|potato(?:es)?|pasta|spaghetti|penne|noodles?|quinoa|couscous|bulgur|barley|farro|polenta|bread|toast|bagel|english muffin|pita|naan|tortillas?|wraps?|oats?|oatmeal|granola|muesli|cereal|crackers?|rice cakes?|pretzels?|corn|grits|risotto|arborio)\b/;
const FAT_WORDS = /\b(?:avocados?|almonds?|walnuts?|pecans?|cashews?|pistachios?|peanuts?|hazelnuts?|macadamias?|nuts|seeds?|chia|flax|tahini|olives?|(?:almond|peanut|cashew|sunflower|nut|seed) butter)\b/;
const FAT_FRUIT = /^(?:avocados?|coconuts?|olives?)\b/;
const NOT_A_SIDE = /\b(?:pouch(?:es)?|juice|soda|syrup|candy|cookies?|cake|pie|chips?|fries|ice cream|sauce|soup|ketchup|dressing)\b/;

export function sidePartOf(name: string): SidePart | null {
  const lower = name.toLowerCase();
  if (NOT_A_SIDE.test(lower) || (pairingFamily(lower) && !/\bbeans\b/.test(lower))) return null;
  const label = classifyWholeFood({ foodName: name })?.label;
  if (label === "vegetables" || (VEG_WORDS.test(lower) && !STARCH_WORDS.test(lower.split(",")[0]))) return "veg";
  if (FAT_FRUIT.test(lower) || label === "plant oil" || label === "tree nuts" || label === "peanuts"
    || label === "seeds" || label === "sesame" || FAT_WORDS.test(lower) || HEAD_FAT.test(headOf(lower))) return "fat";
  if (label === "fruit" || FRUIT_WORDS.test(lower)) return "fruit";
  if (label === "grain" || label === "oats" || label === "potato" || label === "corn" || label === "legume" || STARCH_WORDS.test(lower)) return "starch";
  return null;
}
