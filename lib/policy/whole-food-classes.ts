/** Whole-food class patterns and intrinsic allergens used by lib/policy/whole-foods.ts. */
export type WholeFoodClass = {
  label: string;
  pattern: RegExp;
  intrinsic: (normalizedName: string) => readonly string[];
};
const fixed = (...keys: readonly string[]) => () => keys;
const GLUTEN_FREE_CLAIM = /\bgluten[\s-]?free\b/;
const c = (label: string, intrinsic: WholeFoodClass["intrinsic"], pattern: RegExp): WholeFoodClass => ({ label, intrinsic, pattern });
export const WHOLE_FOOD_CLASSES: readonly WholeFoodClass[] = [
  c("fish", fixed("fish"), /^(?:(?:ahi|yellowfin|albacore|skipjack|bluefin|bigeye|chunk light|white)\s+)?(?:fish|tuna|salmon|cod|tilapia|halibut|trout|haddock|pollock|sardines?|mackerel|anchov(?:y|ies)|bass|herring|catfish|swordfish|snapper|flounder|sole)s?$/),
  c("shellfish", fixed("shellfish", "crustacean"), /^(?:shrimps?|prawns?|crabs?|lobsters?|crayfish|crawfish|langoustines?|mussels?|clams?|oysters?|scallops?|squid|calamari|octopus|krill)$/),
  c("poultry", fixed(), /^(?:ground\s+)?(?:chicken|turkey|duck|goose|hen|cornish hen)(?:\s+(?:breasts?|thighs?|drumsticks?|wings?|legs?|tenderloins?))?$/),
  c("red meat", fixed(), /^(?:ground\s+)?(?:beef|pork|lamb|veal|bison|venison|goat|mutton|(?:sirloin|ribeye|rib eye|strip|flank|skirt|flat iron|t-bone|porterhouse)\s+steak)(?:\s+(?:steaks?|chops?|loins?|tenderloins?|ribs?|roasts?))?$/),
  c("egg", fixed("egg"), /^eggs?(?:\s+(?:whites?|yolks?))?$/),
  c("dairy", fixed("dairy"), /^(?:milk|cream|butter|ghee|kefir|whey|cheese|cheddar|mozzarella|parmesan|ricotta|cottage cheese|yogurt|yoghurt)$/),
  c("oats", (n) => (GLUTEN_FREE_CLAIM.test(n) ? [] : ["gluten", "wheat"]), /^(?:oats?|rolled oats|steel-cut oats|oatmeal)(?:\s+gluten[\s-]?free)?$/),
  c("grain", fixed("gluten", "wheat"), /^(?:wheat(?:\s+berries)?|barley|rye|spelt|farro|semolina|couscous|bulgur|durum|kamut|einkorn|emmer|triticale)s?$/),
  c("grain", fixed(), /^(?:(?:(?:white|brown|jasmine|basmati|wild|long-grain|medium-grain|short-grain)\s+)?rice|quinoa|buckwheat|millet)$/),
  c("potato", fixed(), /^(?:sweet\s+)?potato(?:es)?$/),
  c("corn", fixed(), /^corn$/),
  c("legume", fixed(), /^(?:(?:(?:black|pinto|kidney|lima|navy|white)\s+)?beans?|lentils?|chickpeas?|garbanzo beans?|peas?)$/),
  c("soy", fixed("soy"), /^(?:soybeans?|tofu|edamame)$/),
  c("tree nuts", fixed("tree-nut"), /^(?:almonds?|cashews?|walnuts?|pecans?|pistachios?|hazelnuts?|macadamias?|brazil nuts?|pine nuts?|filberts?)$/),
  c("peanuts", fixed("peanut"), /^(?:peanuts?|groundnuts?)$/),
  c("sesame", fixed("sesame"), /^sesame(?:\s+seeds?)?$/),
  c("seeds", fixed(), /^(?:chia|flax|pumpkin|sunflower|hemp)\s+seeds?$/),
  c("vegetables", fixed(), /^(?:broccoli|spinach|carrots?|cauliflower|kale|cabbage|zucchini|cucumbers?|lettuce|bell peppers?|onions?|garlic|tomato(?:es)?|celery|asparagus|green beans?|mushrooms?)$/),
  c("fruit", (n) => (/^coconuts?$/.test(n) ? ["tree-nut"] : []), /^(?:apples?|bananas?|oranges?|grapes?|strawberries|blueberries|pears?|peaches?|plums?|mangoe?s?|pineapples?|watermelons?|melons?|cantaloupes?|honeydews?|cherries|kiwis?|lemons?|limes?|apricots?|nectarines?|raspberries|blackberries|cranberries|pomegranates?|figs?|dates?|coconuts?|avocados?)$/),
  c("plant oil", fixed(), /^(?:(?:(?:extra[\s-]virgin\s+)?olive|avocado)\s+oil|oil\s+(?:olive|avocado))$/),
  c("water", fixed(), /^(?:(?:bottled|tap|drinking|spring)\s+)?water(?:\s+(?:bottled|tap|drinking|municipal|spring)(?:\s+generic)?)?$/),
];
