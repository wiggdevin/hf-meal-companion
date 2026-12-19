/** Fail-closed plant-only label parser for animal diet facets (default off until reviewed). */
export const DIET_LABEL_CLEARANCE_DEFAULT = false;
let clearance = DIET_LABEL_CLEARANCE_DEFAULT;
export const dietLabelClearanceEnabled = (): boolean => clearance;
export function overrideDietLabelClearanceForReport(on: boolean): void { clearance = on; }
export const LABEL_CLEARABLE_FACETS = ["animal_product", "meat", "pork", "beef", "fish_seafood", "shellfish"] as const;
export type LabelClearableFacet = (typeof LABEL_CLEARABLE_FACETS)[number];
const PLANT_INGREDIENTS: ReadonlySet<string> = new Set(
  ("water|filtered water|salt|sea salt|kosher salt|iodized salt|potassium chloride|calcium chloride|calcium sulfate|magnesium chloride|"
  + "sodium bicarbonate|baking soda|potassium iodide|citric acid|ascorbic acid|vitamin c|acetic acid|malic acid|tartaric acid|"
  + "disodium edta|calcium disodium edta|sodium benzoate|potassium sorbate|sorbic acid|sodium metabisulfite|sodium bisulfite|erythorbic acid|sodium erythorbate|"
  + "niacin|reduced iron|iron|ferrous sulfate|thiamine mononitrate|thiamin mononitrate|riboflavin|folic acid|"
  + "vinegar|distilled vinegar|white vinegar|apple cider vinegar|rice vinegar|yeast|baking powder|sodium acid pyrophosphate|monocalcium phosphate|"
  + "organic sugar|organic cane sugar|organic brown sugar|beet sugar|coconut sugar|maple syrup|agave syrup|agave nectar|corn syrup|brown rice syrup|molasses|dextrose|stevia|stevia leaf extract|"
  + "canola oil|sunflower oil|high oleic sunflower oil|safflower oil|high oleic safflower oil|olive oil|extra virgin olive oil|soybean oil|corn oil|palm oil|palm fruit oil|coconut oil|"
  + "sesame oil|peanut oil|avocado oil|rice bran oil|cottonseed oil|vegetable oil|canola|sunflower|safflower|soybean|palm|olive|cottonseed|palm kernel|"
  + "corn starch|cornstarch|potato starch|tapioca starch|tapioca|rice starch|modified corn starch|modified food starch|"
  + "rice|brown rice|white rice|long grain rice|wild rice|oats|rolled oats|whole grain oats|barley|quinoa|millet|buckwheat|wheat flour|whole wheat flour|enriched wheat flour|enriched flour|"
  + "unbleached wheat flour|bleached wheat flour|semolina|durum wheat semolina|corn flour|corn masa flour|cornmeal|rice flour|oat flour|wheat|corn|sweet corn|whole kernel corn|lime|"
  + "beans|black beans|kidney beans|red kidney beans|dark red kidney beans|light red kidney beans|pinto beans|navy beans|great northern beans|cannellini beans|white beans|small white beans|"
  + "garbanzo beans|chickpeas|lentils|green lentils|red lentils|brown lentils|black eyed peas|black-eyed peas|split peas|lima beans|butter beans|fava beans|mung beans|adzuki beans|soybeans|edamame|"
  + "peas|green peas|green beans|cut green beans|prepared beans|prepared black beans|prepared pinto beans|prepared kidney beans|prepared chickpeas|prepared garbanzo beans|"
  + "tomatoes|tomato|diced tomatoes|tomato paste|tomato puree|crushed tomatoes|tomato juice|onion|onions|dehydrated onion|onion powder|garlic|dehydrated garlic|garlic powder|"
  + "carrots|carrot|celery|potatoes|potato|sweet potatoes|spinach|kale|cabbage|broccoli|cauliflower|zucchini|squash|pumpkin|bell peppers|red bell peppers|green bell peppers|peppers|"
  + "jalapeno peppers|jalapeño peppers|green chiles|chili peppers|mushrooms|shiitake mushrooms|button mushrooms|oyster mushrooms|olives|ripe olives|black olives|green olives|cucumbers|artichoke hearts|beets|"
  + "asparagus|pineapple|peaches|pears|apples|applesauce|mandarin oranges|lemon juice|lime juice|concentrated lemon juice|orange juice|apple juice|grape juice|white grape juice|pineapple juice|pear juice|"
  + "fruit juice|coconut|coconut milk|coconut cream|raisins|dates|almonds|cashews|walnuts|pecans|peanuts|pistachios|hazelnuts|sunflower seeds|pumpkin seeds|sesame seeds|chia seeds|flaxseed|flax seeds|tofu|soy protein isolate|soy flour|"
  + "spice|spices|black pepper|pepper|paprika|cumin|chili powder|oregano|basil|parsley|cilantro|thyme|rosemary|bay leaf|turmeric|cinnamon|nutmeg|ginger|cayenne pepper|red pepper|dried basil|dried oregano|mustard seed|dill|sage|"
  + "xanthan gum|guar gum|locust bean gum|gellan gum|pectin|fruit pectin|agar|carrageenan|cellulose gum").split("|"),
);
const PURPOSE_NOTES: ReadonlySet<string> = new Set(
  ("firming agent|a firming agent|preservative|a preservative|as a preservative|antioxidant|an antioxidant|color|for color|leavening|acidulant|"
  + "to preserve freshness|to preserve color|to promote color retention|to retain color|to protect flavor|to protect quality|used to protect quality|to maintain freshness|anticaking agent|to prevent caking").split("|"),
);
const TRAILING_WORDS: ReadonlySet<string> = new Set(
  ("contains may contain traces trace of and or produced manufactured processed made packed in on a the facility plant that which also processes handles uses shared equipment with products "
  + "wheat soy soybean soybeans peanut peanuts tree nut nuts sesame almond almonds cashew cashews walnut walnuts pecan pecans pistachio pistachios hazelnut hazelnuts coconut macadamia brazil").split(" "),
);
const TRAILING_START = /^(?:contains|may contain|produced in|manufactured in|processed in|made in a facility|packed in a facility|made on shared equipment)\b/;
const LESS_THAN = /^(?:contains )?(?:(?:less than )?\d+(?:\.\d+)?\s?% (?:or less )?of|one or more of(?: the following)?):?\s*/;
function isTrailingStatement(sentence: string): boolean {
  if (!TRAILING_START.test(sentence)) return false;
  const words = sentence.split(/[\s,;:]+/).filter(Boolean);
  return words.length > 2 - (sentence.startsWith("contains") ? 1 : 0) && words.every((w) => TRAILING_WORDS.has(w));
}
export type ParsedIngredient = { name: string; parts: ParsedIngredient[] };

export function parseIngredientStatement(raw: string | null | undefined): ParsedIngredient[] | null {
  if (!raw) return null;
  const text = raw.trim().toLowerCase().replace(/\s+/g, " ").replace(/^ingredients?\s*:\s*/, "");
  const sentences = splitSentences(text);
  if (!sentences || !sentences.slice(1).every(isTrailingStatement)) return null;
  const items = splitItems(sentences[0]);
  return items && items.length >= 2 ? items : null;
}

function splitSentences(text: string): string[] | null {
  const out: string[] = [];
  let depth = 0, current = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(" || ch === "[") depth += 1;
    if (ch === ")" || ch === "]") depth -= 1;
    if (depth < 0) return null;
    if (ch === "." && depth === 0 && !(/\d/.test(text[i - 1] ?? "") && /\d/.test(text[i + 1] ?? ""))) {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (depth !== 0 || out.length === 0 || out[0] === "") return null;
  const tail = current.trim();
  if (tail) out.push(tail);
  return out.filter((s, i) => i === 0 || s !== "");
}

function splitItems(list: string): ParsedIngredient[] | null {
  const pieces: string[] = [];
  let depth = 0, current = "";
  for (let i = 0; i < list.length; i += 1) {
    const ch = list[i];
    if (ch === "(" || ch === "[") depth += 1;
    if (ch === ")" || ch === "]") depth -= 1;
    if (depth === 0 && (ch === "," || ch === ";")) { pieces.push(current); current = ""; continue; }
    if (depth === 0) {
      const join = /^ (?:and\/or|and|or|&) (?!less\b)/.exec(list.slice(i));
      if (join) {
        if (current.trim() !== "" || pieces.length === 0) pieces.push(current);
        current = "";
        i += join[0].length - 1;
        continue;
      }
    }
    current += ch;
  }
  pieces.push(current);
  const items: ParsedIngredient[] = [];
  for (const piece of pieces) {
    const item = parseItem(piece.trim().replace(/^(?:and\/or|and|or)\s+/, ""));
    if (!item) return null;
    items.push(item);
  }
  return items;
}

function parseItem(raw: string): ParsedIngredient | null {
  const text = raw.replace(/\*+/g, "").trim().replace(LESS_THAN, "").trim();
  if (!text) return null;
  const [p, b] = [text.indexOf("("), text.indexOf("[")];
  const open = p < 0 ? b : b < 0 ? p : Math.min(p, b);
  if (open < 0) return { name: text, parts: [] };
  const close = text.lastIndexOf(text[open] === "(" ? ")" : "]");
  if (close !== text.length - 1) return null;
  const name = text.slice(0, open).trim();
  const inner = text.slice(open + 1, close).trim();
  if (!name || !inner) return null;
  if (PURPOSE_NOTES.has(inner)) return { name, parts: [] };
  const parts = splitItems(inner);
  return parts && parts.length > 0 ? { name, parts } : null;
}
const plantOnly = (item: ParsedIngredient): boolean =>
  PLANT_INGREDIENTS.has(item.name) && item.parts.every(plantOnly);
export const isPlantOnlyStatement = (text: string | null | undefined): boolean => {
  const items = parseIngredientStatement(text);
  return items !== null && items.every(plantOnly);
};
export const dietLabelRulesOut = (
  facet: string, e: { ingredientsText?: string | null; ingredientsTextIsLabel?: boolean },
): boolean => (LABEL_CLEARABLE_FACETS as readonly string[]).includes(facet)
  && e.ingredientsTextIsLabel === true && isPlantOnlyStatement(e.ingredientsText);
