/** Pure macro-group classification: pure fat → protein → fat food → carb → dominant calories. */
import type { FoodRole } from "@/lib/foods";
import { macroKcal } from "@/lib/scaling";

export type RoleMacros = { protein: number; carbs: number; fat: number };
export type RoleSource = "name" | "calories";
export type RoleJudgment = { role: FoodRole; source: RoleSource };

const PACKING = /\b(?:(?:packed|canned|stored|preserved)\s+)?in\s+(?:\w+\s+)?(?:oil|water|brine|juice|syrup)\b/g;
const FAT_DESCRIPTOR = /\b(?:low|reduced|non|no|less|lean|light|lite|full)[\s-]?fat\b|\bfat[\s-]?free\b|\bnonfat\b/g;
const PURE_FAT = /\b(?:oils?|ghee|lard|tallow|shortening|margarine|suet|drippings|schmaltz)\b|\b(?:beef|pork|chicken|duck|goose|bacon|animal|lamb)\s+(?:fat|grease)\b|^fat\b/;
const PROTEIN = new RegExp(`\\b(?:${[
  "beef", "steaks?", "sirloin", "brisket", "veal", "bison", "buffalo", "venison", "deer", "elk",
  "game meat", "lamb", "mutton", "goat", "pork", "ham", "prosciutto", "chicken", "turkey", "duck",
  "goose", "quail", "poultry", "meat", "meatballs?", "jerky", "bacon", "sausages?", "pepperoni",
  "salami", "chorizo", "hot\\s*dogs?", "frankfurters?", "wieners?", "bratwursts?", "kielbasa",
  "andouille", "pastrami", "bologna", "mortadella", "pancetta", "soppressata", "capicola",
  "bresaola", "liverwurst", "liver", "kidneys?", "giblets", "tripe", "offal", "fish", "salmon",
  "tuna", "albacore", "cod", "tilapia", "halibut", "trout", "sardines?", "anchov(?:y|ies)",
  "mackerel", "mahi(?:[\\s-]mahi)?", "snapper", "sea bass", "catfish", "pollock", "haddock",
  "swordfish", "shrimp", "prawns?", "crab", "lobster", "scallops?", "clams?", "mussels?", "oysters?",
  "squid", "calamari", "octopus", "eggs?", "egg whites?", "tofu", "tempeh", "seitan", "whey",
  "protein powder", "protein shake", "cottage cheese", "greek yogh?urt", "skyr",
].join("|")})\\b`);
const NOT_PROTEIN = /\begg\s+(?:noodles?|pasta|bread|rolls?|bagels?|nog)\b|\b(?:fish|oyster|anchovy|buffalo|steak|duck)\s+sauce\b|\bcrab\s*apples?\b|\b(?:oyster|chicken)\s+mushrooms?\b|\bchicken\s+of\s+the\s+woods\b|\bswedish\s+fish\b|\bhot\s*dog\s+(?:buns?|rolls?)\b|\bkidney\s+beans?\b/g;
const FAT_FOOD = /\b(?:butter|nut butters?|nuts?|almonds?|walnuts?|pecans?|cashews?|pistachios?|macadamias?|hazelnuts?|peanuts?|seeds?|tahini|avocados?|guacamole|olives?|coconut|mayo|mayonnaise|aioli|cream cheese|heavy cream|whipping cream|sour cream)\b/;
const DAIRY = /\b(?:cheeses?|milks?|mozzarella|ricotta|feta|yogh?urts?|kefir|cream|curds?|paneer|halloumi|burrata|butter)\b/;
const DAIRY_ANIMAL = /\b(?:goat|buffalo)(?:'s)?\b/g;
const NOT_FAT = /\b(?:butter\s+(?:beans?|lettuce)|coconut\s+water|seeded\s+bread|pomegranate\s+seeds?)\b/g;
const NUT_SOURCE = /\b(?:nuts?|almonds?|walnuts?|pecans?|cashews?|pistachios?|macadamias?|hazelnuts?|peanuts?|seeds?|coconut)\b/g;
const NUT_PRODUCT = /\b(?:milks?|beverages?|drinks?|water|sugars?|syrups?|nectar|flour|aminos)\b/;
const CARB = new RegExp(`\\b(?:${[
  "fruits?", "apples?", "crabapples?", "applesauce", "bananas?", "berr(?:y|ies)", "strawberr(?:y|ies)",
  "blueberr(?:y|ies)", "raspberr(?:y|ies)", "blackberr(?:y|ies)", "cranberr(?:y|ies)", "cherr(?:y|ies)",
  "grapes?", "grapefruits?", "oranges?", "mandarins?", "clementines?", "tangerines?", "lemons?", "limes?",
  "mangos?", "mangoes", "melons?", "cantaloupe", "honeydew", "watermelon", "pears?", "peach(?:es)?",
  "plums?", "prunes?", "nectarines?", "apricots?", "pineapples?", "papayas?", "kiwis?", "kiwifruit",
  "figs?", "dates", "raisins", "pomegranates?", "rice", "oats?", "oatmeal", "porridge", "granola",
  "bread", "bagels?", "buns?", "rolls?", "muffins?", "pancakes?", "waffles?", "toast", "pasta",
  "noodles?", "spaghetti", "macaroni", "tortillas?", "cereal", "crackers?", "quinoa", "couscous",
  "barley", "farro", "bulgur", "millet", "polenta", "grits", "potato(?:es)?", "sweet potato(?:es)?",
  "yams?", "squash", "pumpkin", "corn", "flour", "honey", "maple syrup", "syrup", "sugar", "jam",
  "jelly", "juice",
].join("|")})\\b`);

const plainName = (name: string) =>
  name.toLowerCase().replace(PACKING, " ").replace(FAT_DESCRIPTOR, " ").replace(/\s+/g, " ").trim();

export function roleFromName(name: string): FoodRole | null {
  const lower = plainName(name);
  if (!lower) return null;
  if (PURE_FAT.test(lower)) return "fat";
  const proteinText = lower.replace(NOT_PROTEIN, " ");
  if (PROTEIN.test(DAIRY.test(lower) ? proteinText.replace(DAIRY_ANIMAL, " ") : proteinText)) return "protein";
  const fatText = lower.replace(NOT_FAT, " ");
  if (FAT_FOOD.test(fatText)) {
    return !NUT_PRODUCT.test(lower) || FAT_FOOD.test(fatText.replace(NUT_SOURCE, " ")) ? "fat" : null;
  }
  return CARB.test(lower) ? "carb" : null;
}

export function roleFromCalories(macros: RoleMacros): FoodRole | null {
  const pos = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);
  const protein = macroKcal({ protein: pos(macros.protein), carbs: 0, fat: 0 });
  const carbs = macroKcal({ protein: 0, carbs: pos(macros.carbs), fat: 0 });
  const fat = macroKcal({ protein: 0, carbs: 0, fat: pos(macros.fat) });
  if (protein + carbs + fat <= 0) return null;
  if (protein >= carbs && protein >= fat) return "protein";
  return carbs >= fat ? "carb" : "fat";
}

export function judgeFoodRole(name: string, macros: RoleMacros): RoleJudgment | null {
  const byName = roleFromName(name);
  if (byName) return { role: byName, source: "name" };
  const byCalories = roleFromCalories(macros);
  return byCalories ? { role: byCalories, source: "calories" } : null;
}

export const inferFoodRole = (name: string, macros: RoleMacros, fallback: FoodRole = "carb"): FoodRole =>
  judgeFoodRole(name, macros)?.role ?? fallback;
