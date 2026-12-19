/** Fail-closed plain whole-food classifier for `no_evidence` allergen and animal-facet fallbacks. */
import { policyCategoriesFor } from "@/lib/catalog/category-map";
import { WHOLE_FOOD_CLASSES } from "@/lib/policy/whole-food-classes";

export type WholeFoodMatch = { label: string; intrinsic: readonly string[] };
const COOKING_WORDS =
  "raw|cooked|boiled|steamed|baked|roasted|grilled|poached|dried|fresh|frozen|broiled|braised|"
  + "hard-boiled|pan-fried|dry heat";
const BARE_COOKING_STATE = new RegExp(`^(?:${COOKING_WORDS})$`, "i");
const LEAN_RATIO = "\\d{1,3}/\\d{1,3}|\\d{1,3}%\\s*lean";
// Trailing-only so leading dish words (e.g. "Baked beans") are never stripped.
const TRAILING_STATE_WORD = new RegExp(`[\\s,]+(?:${COOKING_WORDS}|${LEAN_RATIO})$`, "i");
const PREPARED = new RegExp(
  "\\b(?:bread(?:ed|ing)?|batter(?:ed)?|fried|refried|sauce[sd]?|gravy|glaze[sd]?|"
  + "marinad(?:e|ed)|season(?:ed|ing)?|stuff(?:ed|ing)|smoked|cured|sausages?|patt(?:y|ies)|"
  + "nuggets?|mix(?:es)?|powder|bars?|drinks?|shakes?|flavou?red|imitation|casseroles?|salads?|"
  + "soups?|stews?|pie|jerky|canned|broth|stock|spread|dip|chips?|crisps?|teriyaki|bbq|"
  + "barbecue|buffalo|cajun|blackened|jerk|loaf|meatballs?|dumplings?|pizza|burger|wrap|taco|"
  + "burrito|rotisserie|sticks?|prepared|fast food|restaurant|coated|battered|"
  + "baked beans|au gratin|gratin|scalloped|mashed|creamed|candied|hash browns?|home-prepared|"
  + "beans?,\\s*baked|apples?,\\s*baked|bananas?,\\s*baked|pears?,\\s*baked|peach(?:es)?,\\s*baked|plums?,\\s*baked)\\b",
  "i",
);
const COMPOUND = /\b(?:with|and)\b|[&+]/i;
const PLAIN_DESCRIPTORS = new Set(
  ("white|brown|long-grain|medium-grain|short-grain|regular|enriched|unenriched|parboiled|jasmine|basmati|wild|fresh|frozen|raw|"
  + "meat only|breast|breasts|thigh|thighs|drumstick|drumsticks|wing|wings|leg|legs|skinless|boneless|broilers or fryers|lean|trimmed|"
  + "separable lean|separable lean and fat|select|choice|whole|atlantic|pacific|farmed|sockeye|coho|chinook|yellowfin|albacore|skipjack|"
  + "bluefin|light|large|medium|small|grade a|wild sockeye|atlantic farmed|with skin|ground|drained|without salt|firm|peeled|wild caught|skin eaten|"
  + "skin not eaten|without peel|red|ripe|year round average|top sirloin|steak|separable lean only").split("|"),
);
const TRIM_GRADE = /^trimmed to (?:0|1\/8|1\/4)" fat$/;
const CLASS_DESCRIPTORS: Readonly<Record<string, ReadonlySet<string>>> = {
  shellfish: new Set(["bay", "sea", "patagonian"]), fruit: new Set(["hass"]),
};
const WITHOUT_SAUCE = /\bwithout sauce\b/g;
const OIL_USE_NOTE = /^(oil, (?:olive|avocado)), salad or cooking$/;
const PAREN_QUALIFIERS = /\s*\((cantaloupe|honeydew|hass|bay|sea|patagonian)\)/g;
const ANIMAL_FLESH = new Set(["fish", "shellfish", "poultry", "red meat"]);
const COOKED = /\b(?:baked|roasted|cooked|grilled|poached|fried|stewed|broiled|braised|caramelized|candied|saut[eé]ed)\b/;
const PLANT_CLASSES = new Set("water|plant oil|grain|oats|potato|corn|legume|soy|tree nuts|peanuts|sesame|seeds|vegetables|fruit".split("|"));
const isPlainDescriptor = (segment: string) =>
  segment === "" || PLAIN_DESCRIPTORS.has(segment) || TRIM_GRADE.test(segment);
function normalize(name: string): string {
  const folded = name.toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ").trim();
  if (BARE_COOKING_STATE.test(folded)) return "";
  let result = folded;
  for (let next = result.replace(TRAILING_STATE_WORD, "").trim(); next !== result;
    next = result.replace(TRAILING_STATE_WORD, "").trim()) {
    result = next;
    if (BARE_COOKING_STATE.test(result)) return "";
  }
  return result;
}

function hasDisqualifyingIngredients(foodNameLower: string, text: string | null | undefined): boolean {
  const items = (text ?? "").split(",").map((p) => p.trim().toLowerCase()).filter(Boolean);
  return items.length > 1 || (items.length === 1 && items[0] !== foodNameLower);
}

function matchClass(name: string): WholeFoodMatch | null {
  for (const c of WHOLE_FOOD_CLASSES) {
    if (c.pattern.test(name)) return { label: c.label, intrinsic: c.intrinsic(name) };
  }
  return null;
}

function classifyName(input: Parameters<typeof classifyWholeFood>[0]): WholeFoodMatch | null {
  if (input.packaged || (input.brand != null && input.brand.trim() !== "")) return null;
  const raw = (input.foodName ?? "").trim();
  if (!raw || hasDisqualifyingIngredients(raw.toLowerCase(), input.ingredientsText)) return null;
  const lower = raw.toLowerCase().replace(WITHOUT_SAUCE, "").replace(OIL_USE_NOTE, "$1")
    .replace(PAREN_QUALIFIERS, ", $1");
  if (PREPARED.test(lower)) return null;
  if (!lower.includes(",")) return COMPOUND.test(lower) ? null : matchClass(normalize(lower));
  if (!COMPOUND.test(lower)) {
    const direct = matchClass(normalize(lower));
    if (direct) return direct;
  }
  const segments = lower.split(",").map((p) => p.trim()).filter(Boolean);
  const head = normalize(segments[0] ?? "");
  if (COMPOUND.test(head)) return null;
  const rest = segments.slice(1).map(normalize);
  for (const c of WHOLE_FOOD_CLASSES) {
    if (!c.pattern.test(head)) continue;
    const accepted = rest.every((s) =>
      isPlainDescriptor(s) || c.pattern.test(s) || (CLASS_DESCRIPTORS[c.label]?.has(s) ?? false));
    if (!accepted) continue;
    const named = [head, ...rest.filter((s) => c.pattern.test(s))];
    return { label: c.label, intrinsic: [...new Set(named.flatMap((s) => c.intrinsic(s)))] };
  }
  return null;
}

export function classifyWholeFood(input: {
  foodName?: string | null; brand?: string | null; ingredientsText?: string | null; packaged?: boolean;
}): WholeFoodMatch | null {
  const match = classifyName(input);
  if (!match) return null;
  const lower = (input.foodName ?? "").toLowerCase();
  if (match.label === "dairy" && /\bfrozen\b/.test(lower)) return null;
  if (match.label === "fruit" && COOKED.test(lower)) return null;
  if (ANIMAL_FLESH.has(match.label) && /\bdried\b/.test(lower)) return null;
  return match;
}
export const namesPreparedOrCompound = (name: string): boolean => {
  const lower = name.toLowerCase();
  return PREPARED.test(lower) || COMPOUND.test(lower);
};
export const clearanceNameOf = (input: { foodName?: string | null; wholeFoodName?: string | null }) =>
  input.wholeFoodName !== undefined ? input.wholeFoodName : input.foodName;
export function absentAnimalFacets(match: WholeFoodMatch): readonly string[] {
  if (PLANT_CLASSES.has(match.label)) return ["meat", "fish_seafood", "shellfish", "animal_product", "pork", "beef"];
  if (match.label === "egg" || match.label === "dairy") return ["meat", "fish_seafood", "shellfish", "pork", "beef"];
  if (match.label === "poultry") return ["fish_seafood", "shellfish", "pork", "beef"];
  if (match.label === "fish") return ["shellfish", "pork", "beef"];
  if (match.label === "shellfish") return ["pork", "beef"];
  return [];
}

export function nameCategories(foodName: string | null | undefined): string[] | null {
  const name = (foodName ?? "").trim();
  return name === "" ? null : policyCategoriesFor({ description: name, category: null });
}
