/** Fail-closed proof that a custom allergen name differs from a plain whole food. */
import { normalizeRuleText } from "@/lib/policy/custom-rules";

export const FOOD_GROUPS: readonly string[] = [
  "apple", "banana", "orange|mandarin|tangerine|clementine", "grape|raisin", "strawberry",
  "blueberry", "pear", "peach|nectarine", "plum|prune", "mango", "pineapple", "watermelon",
  "cantaloupe|honeydew|muskmelon", "kiwi", "lemon", "lime", "apricot", "raspberry", "blackberry",
  "cranberry", "pomegranate", "fig", "date", "coconut", "avocado", "cherry", "olive", "water",
  "chicken|hen|cornish hen|turkey|duck|goose",
  "beef|veal|steak|ribeye|rib eye|sirloin|porterhouse|t bone|flank|skirt|brisket|pork|ham|bacon|lamb|mutton|goat|bison|buffalo|venison",
  "tuna|ahi|yellowfin|albacore|skipjack|bluefin|bigeye|salmon|trout|cod|tilapia|halibut|haddock|pollock|sardine|herring|pilchard|mackerel|anchovy|bass|catfish|swordfish|snapper|flounder|sole",
  "shrimp|prawn|crab|lobster|langoustine|crayfish|crawfish|krill|mussel|clam|oyster|scallop|squid|calamari|octopus",
  "egg|yolk",
  "milk|cream|butter|ghee|kefir|whey|cheese|cheddar|mozzarella|parmesan|ricotta|yogurt|yoghurt",
  "wheat|spelt|farro|semolina|couscous|bulgur|durum|kamut|einkorn|emmer|triticale|rye", "barley",
  "rice", "quinoa", "buckwheat", "millet", "oat|oatmeal", "corn|maize", "potato", "sweet potato|yam",
  "broccoli|cauliflower|kale|cabbage|collard|brussel sprout|kohlrabi", "spinach", "carrot",
  "zucchini|courgette|pumpkin|squash", "cucumber", "lettuce", "bell pepper|capsicum",
  "onion|shallot", "garlic", "tomato", "celery", "asparagus", "mushroom",
  "chickpea|garbanzo|garbanzo bean", "lentil", "pea", "lima bean", "soy|soybean|tofu|edamame",
  "black bean|pinto bean|kidney bean|navy bean|white bean|green bean|string bean|haricot",
  "peanut|groundnut", "almond", "cashew|pistachio", "walnut|pecan", "hazelnut|filbert",
  "macadamia", "brazil nut", "pine nut", "sesame", "chia", "flax|flaxseed|linseed", "sunflower", "hemp",
];
const GROUP_OF = new Map(FOOD_GROUPS.flatMap((row, i) => row.split("|").map((n) => [normalizeRuleText(n), i] as const)));
export function provenDifferentFood(name: string, foodName: string): boolean {
  const own = normalizeRuleText(name);
  const ownGroup = GROUP_OF.get(own);
  if (ownGroup === undefined) return false;
  const food = normalizeRuleText(foodName);
  const padded = ` ${food} `;
  const groups = [...GROUP_OF].filter(([alias]) => padded.includes(` ${alias} `)).map(([, g]) => g);
  if (groups.length === 0 || groups.includes(ownGroup)) return false;
  const words = new Set(food.split(" "));
  return !own.split(" ").some((w) => words.has(w)) && !food.includes(own);
}
