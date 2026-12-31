/** Occasion plate templates and whole-plate coherence checks. Pure. */
import type { Part } from "@/lib/coach/portion-bands";
import type { Occasion } from "@/lib/meals/occasion";

export type TemplateKey = "breakfast" | "main" | "snack";
type Requirement = readonly Part[];
export type Template = {
  key: TemplateKey; required: readonly Requirement[]; optional: readonly Part[];
  vegIfAvailable: boolean; never: readonly Part[];
};

export const TEMPLATES: Readonly<Record<TemplateKey, Template>> = {
  breakfast: { key: "breakfast", required: [["anchor"], ["starch", "fruit"]], optional: ["starch", "fruit", "veg", "fat", "protein"], vegIfAvailable: false, never: [] },
  main: { key: "main", required: [["anchor"], ["starch"]], optional: ["veg", "fat"], vegIfAvailable: true, never: ["fruit", "protein"] },
  snack: { key: "snack", required: [["anchor"]], optional: ["fruit", "starch", "fat"], vegIfAvailable: false, never: ["veg", "protein"] },
};

export const ANCHORLESS_SNACK: Template = {
  key: "snack", required: [["fruit"], ["fat"]], optional: ["starch"], vegIfAvailable: false, never: ["anchor", "veg", "protein"],
};

export function templateFor(occasion: Occasion, untimed = false, anchorUsual: readonly Occasion[] = []): TemplateKey {
  if (occasion === "breakfast") return "breakfast";
  if (occasion === "snack") return "snack";
  return untimed && anchorUsual.includes("breakfast") ? "breakfast" : "main";
}

export function unmetRequirements(
  template: Template, parts: readonly Part[], context: { anchorCarriesStarch: boolean },
): Requirement[] {
  const has = (part: Part) => parts.includes(part);
  const unmet: Requirement[] = [];
  for (const req of template.required) {
    const carb = req.includes("starch") || req.includes("fruit");
    if (carb && context.anchorCarriesStarch && has("anchor")) continue;
    if (!req.some(has)) unmet.push(req);
  }
  if (parts.some((p) => template.never.includes(p))) unmet.push([]);
  return unmet;
}

const PART_WORD: Record<Part, string> = { anchor: "protein", protein: "protein", starch: "starch", veg: "vegetable", fruit: "fruit", fat: "fat" };

export function shortageReason(occasion: Occasion, missing: readonly Part[], foodWorld: "open" | "closed" = "closed"): string {
  const words = [...new Set(missing.map((p) => PART_WORD[p]))];
  const when = occasion === "other" ? "" : `${occasion} `;
  return `No ${when}${words.length ? words.join(" or ") : "food"} fits yet — try another food${foodWorld === "open" ? " or Favor one you like" : ""}`;
}

const SWEET_PROTEIN = /\byog(?:h)?urt\b|\bskyr\b|\bquark\b|\bcottage cheese\b|\b(?:whey|casein)\b|\bprotein (?:powder|shake|drink)\b/i;
const SWEET_BASE = /\b(?:oat|oats|oatmeal|porridge|muesli|granola|cereal|toast|bread|bagel|pancakes?|waffles?|crepes?|english muffin|roti|chapati|paratha|naan|pita|flatbread|lavash|injera)\b/i;

export function coherentWhole(template: TemplateKey, rows: readonly { food: { name: string }; part: Part }[]): boolean {
  if (template !== "breakfast" && template !== "snack") return true;
  const has = (part: Part) => rows.some((r) => r.part === part);
  if (has("fruit") && has("veg")) return false;
  const sweet = has("fruit") || rows.some((r) => SWEET_PROTEIN.test(r.food.name));
  return !sweet || rows.filter((r) => r.part === "starch").every((r) => SWEET_BASE.test(r.food.name));
}

const COOKING_FAT = /\b(?:oils?|ghee|lard)\b/i;
const NUT_BUTTER = /\b(?:almond|peanut|cashew|sunflower|nut|seed) butter\b/i;
const NUTTY = /\b(?:almonds?|walnuts?|pecans?|cashews?|pistachios?|peanuts?|hazelnuts?|macadamias?|nuts?|seeds?|chia|flax)\b/i;
const POWDER = /\b(?:whey|casein|protein powder)\b/i;
const OATS = /^(?!.*\b(?:rice|oat bread|oat milk)\b).*\b(?:oats?|oatmeal|porridge|muesli|granola|cereal)\b/i;
const SPREAD_ON = /\b(?:bananas?|apples?|bread|toast|bagel|english muffin|pancakes?|waffles?|crackers?|rice cakes?)\b/i;
const BEANS = /^(?!.*\b(?:green|snap|string|pasta|noodles?|flour)\b).*\b(?:edamame|beans|lentils?|chickpeas?|tofu|tempeh)\b/i;
const NOT_MORNING = /\b(?:edamame|lentils?|chickpeas?)\b(?! flour)/i;
const SPOONED = /\b(?:yog(?:h)?urt|skyr|quark|whey|casein|protein powder)\b/i;

/** Sides that each suit the main food can still make a plate nobody wants: oil on fruit, peanut butter on rice, dry protein
 * powder, egg whites alone. This lowers a plate and never removes it, so an account with few foods still gets every meal.
 * `own` is a main food that the person, or their cuisine, does eat at this meal: beans in the morning are then no fault. */
export function appeal(template: TemplateKey, plate: readonly { food: { name: string }; part: Part }[], own = false): number {
  const rows = plate.map(({ food, part }) => ({ part, name: food.name.replace(/\(.*?\)/g, " ") }));
  const some = (test: RegExp, part?: Part) => rows.some((r) => (!part || r.part === part) && test.test(r.name));
  const has = (part: Part) => rows.some((r) => r.part === part), fat = (test: RegExp) => some(test, "fat");
  const veg = has("veg"), fruit = has("fruit"), oats = some(OATS), dairy = some(SWEET_PROTEIN), oil = fat(COOKING_FAT);
  const sweet = oats || fruit || (dairy && !veg), nutButter = fat(NUT_BUTTER), avocado = fat(/\bavocado\b/i) && !oil;
  const faults: [boolean, number][] = [
    [some(POWDER) && !oats && !(fruit && nutButter), 0.5],
    [some(/\begg,? whites?\b/i) && (sweet || !some(/\beggs?\b(?!,? white)/i)), 0.7],
    [sweet && some(BEANS), 0.5],
    [rows.filter((r) => r.part !== "veg" && BEANS.test(r.name)).length > 1, 0.6],
    [!veg && some(SPOONED, "anchor") && rows.some((r) => r.part === "starch" && !SWEET_BASE.test(r.name)), 0.5],
    [template === "breakfast" && !own && some(NOT_MORNING), 0.6],
    [!has("starch") && !fruit && !veg, 0.6],
    [template !== "main" && !fruit && !veg && !avocado, 0.85],
    [sweet && oil, 0.5],
    [sweet && avocado, 0.6],
    [nutButter && (veg || (has("anchor") && !dairy && !oats && !some(SPREAD_ON))), 0.4],
    [!sweet && !oil && !nutButter && fat(NUTTY) && !some(/\b(?:tofu|tempeh)\b/i), 0.8],
  ];
  return faults.reduce((left, [bad, keeps]) => (bad ? left * keeps : left), 1);
}
