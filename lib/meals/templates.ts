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
