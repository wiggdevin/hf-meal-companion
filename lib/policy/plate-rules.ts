/** Deterministic meal-level rules (kosher meat + dairy separation). */
import { allergenFinding, type StoredAllergenEvidence } from "@/lib/policy/allergens";
import type { FacetOutcome, PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { classifyWholeFood, clearanceNameOf } from "@/lib/policy/whole-foods";

export type PlateFoodEvidence = Readonly<{ meat: FacetOutcome; dairy: FacetOutcome }>;
export type PlateFoodInput = Readonly<{
  foodName?: string | null; wholeFoodName?: string | null; ingredientsText?: string | null;
  allergenTags?: readonly string[] | null; dairyEvidence?: StoredAllergenEvidence;
  brand?: string | null; packaged?: boolean;
}>;
export type PlateRuleVerdict =
  | { ok: true }
  | { ok: false; rule: "kosher_meat_dairy"; reason: "meat_with_dairy" | "unproven" };
const MEAT_WORDS = /\b(?:meat|meats|beef|pork|veal|lamb|mutton|goat|venison|bison|chicken|turkey|duck|goose|hen|ham|bacon|sausages?|salami|pepperoni|chorizo|prosciutto|pastrami|jerky|hot dogs?|frankfurters?|meatballs?|gelatin|lard|tallow|suet|broth|stock)\b/i;
const MEAT_CLASSES = new Set(["poultry", "red meat"]);
const NOT_MEAT_CLASSES = new Set([
  "water", "plant oil", "grain", "oats", "potato", "corn", "legume", "soy",
  "tree nuts", "peanuts", "sesame", "seeds", "vegetables", "fruit", "egg", "dairy", "fish", "shellfish",
]);
function meatOutcome(input: PlateFoodInput): FacetOutcome {
  const named = [input.foodName, input.ingredientsText].some((t) => t && MEAT_WORDS.test(t));
  const match = classifyWholeFood({
    foodName: clearanceNameOf(input), brand: input.brand,
    ingredientsText: input.ingredientsText, packaged: input.packaged,
  });
  if (named || (match && MEAT_CLASSES.has(match.label))) return "present";
  return match && NOT_MEAT_CLASSES.has(match.label) ? "absent" : "unknown";
}

export function plateFoodEvidence(input: PlateFoodInput): PlateFoodEvidence {
  const dairy = allergenFinding("dairy", {
    stored: input.dairyEvidence, tags: input.allergenTags, ingredientsText: input.ingredientsText,
    foodName: input.foodName, wholeFoodName: input.wholeFoodName, brand: input.brand, packaged: input.packaged,
  });
  return { meat: meatOutcome(input), dairy: dairy.outcome };
}

export function checkPlateRules(flags: readonly PolicyPreferenceFlag[], foods: readonly PlateFoodEvidence[]): PlateRuleVerdict {
  if (!flags.includes("kosher")) return { ok: true };
  if (foods.some((f) => f.meat === "present") && foods.some((f) => f.dairy === "present")) {
    return { ok: false, rule: "kosher_meat_dairy", reason: "meat_with_dairy" };
  }
  if (foods.some((f) => f.meat === "unknown" || f.dairy === "unknown")) {
    return { ok: false, rule: "kosher_meat_dairy", reason: "unproven" };
  }
  return { ok: true };
}
