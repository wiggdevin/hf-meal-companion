/** Curated, account-filtered starters from the bundled USDA food list. */
import { starterSuggestionEvidence } from "./starter-evidence";
import { dbFood } from "@/lib/food-db";
import type { Profile } from "@/lib/constraints-client";
import type { Food, FoodRole, FoodStatus, FoodUnit } from "@/lib/foods";
import type { ProfileInstance } from "@/lib/policy/profiles/types";
import { activeHardRulesFor } from "@/lib/policy/profiles/account-rules";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { suggestionFoodIdentity, suggestionItemsVerdict } from "@/lib/coach/suggest-verdict";
import { LEGACY_PREFERENCE_FLAGS, type LegacyPreferenceFlag } from "@/lib/policy/profiles/legacy-flag-names";

export type DietStyle = "omnivore" | "pescatarian" | "vegetarian" | "vegan";
export type Starter = {
  id: string; role: FoodRole; unit: FoodUnit; grams: number; diets: readonly DietStyle[];
  allergens?: readonly string[]; mayContain?: readonly string[]; categories?: readonly string[]; default?: boolean;
};
export type StarterRuleHit = { rule: string; verdict: "violates" | "unverified" };
export type StarterMark = "eats" | "avoid" | "neutral";
export type InitialStarterOptions = { preselectDefaults?: boolean };
export type StarterSelectionProblem =
  | { kind: "rule"; foodName: string; rule: string; verdict: StarterRuleHit["verdict"] }
  | { kind: "floor"; role: FoodRole; need: number; have: number };

const ALL = ["omnivore", "pescatarian", "vegetarian", "vegan"] as const;
const ANI = ["omnivore", "pescatarian", "vegetarian"] as const;
const SEA = ["omnivore", "pescatarian"] as const;
const LND = ["omnivore"] as const;
const ROLES = ["protein", "carb", "fat"] as const;
const ROLE_WORDS: Record<FoodRole, string> = { protein: "proteins", carb: "carbs", fat: "fats" };
const S = (id: string, role: FoodRole, unit: FoodUnit, grams: number, diets: readonly DietStyle[], extra: Partial<Starter> = {}): Starter =>
  ({ id, role, unit, grams, diets, ...extra });

export const STARTERS: readonly Starter[] = [
  S("chicken-breast-roasted", "protein", "oz", 28.35, LND, { categories: ["poultry"], default: true }), S("turkey-breast-roasted", "protein", "oz", 28.35, LND, { categories: ["poultry"], default: true }),
  S("ground-beef-90-10-cooked", "protein", "oz", 28.35, LND, { categories: ["beef"], default: true }), S("pork-tenderloin-roasted", "protein", "oz", 28.35, LND, { categories: ["pork"] }),
  S("salmon-wild-sockeye-cooked", "protein", "oz", 28.35, SEA, { categories: ["fish"], allergens: ["fish"], default: true }), S("tuna-canned-in-water-light", "protein", "oz", 28.35, SEA, { categories: ["fish"], allergens: ["fish"], default: true }),
  S("cod-cooked", "protein", "oz", 28.35, SEA, { categories: ["fish"], allergens: ["fish"], default: true }), S("egg-white", "protein", "cup", 243, ANI, { allergens: ["egg"], default: true }),
  S("whey-protein-powder", "protein", "cup", 96, ANI, { allergens: ["dairy"], mayContain: ["soy"] }), S("egg-whole-large", "protein", "whole", 50, ANI, { allergens: ["egg"], default: true }),
  S("greek-yogurt-plain-nonfat", "protein", "cup", 245, ANI, { allergens: ["dairy"], default: true }), S("tofu-firm", "protein", "oz", 28.35, ALL, { allergens: ["soy"], default: true }),
  S("tempeh", "protein", "oz", 28.35, ALL, { allergens: ["soy"], mayContain: ["gluten", "wheat"], default: true }), S("edamame-cooked", "protein", "cup", 155, ALL, { allergens: ["soy"], categories: ["beans"], default: true }),
  S("lentils-cooked", "protein", "cup", 198, ALL, { categories: ["beans"], default: true }), S("black-beans-cooked", "protein", "cup", 172, ALL, { categories: ["beans"], default: true }),
  S("chickpeas-cooked", "protein", "cup", 164, ALL, { categories: ["beans"] }), S("white-beans-cooked", "protein", "cup", 179, ALL, { categories: ["beans"] }),
  S("white-rice-cooked", "carb", "cup", 158, ALL, { default: true }), S("brown-rice-cooked", "carb", "cup", 195, ALL, { default: true }),
  S("quinoa-cooked", "carb", "cup", 185, ALL, { default: true }), S("oatmeal-cooked", "carb", "cup", 234, ALL, { mayContain: ["gluten", "wheat"], default: true }),
  S("potato-baked-with-skin", "carb", "whole", 173, ALL, { default: true }), S("sweet-potato-baked", "carb", "whole", 114, ALL, { default: true }),
  S("banana", "carb", "whole", 118, ALL, { default: true }), S("apple-with-skin", "carb", "whole", 182, ALL, { allergens: ["apple"], categories: ["apple"] }),
  S("white-bread", "carb", "whole", 29, ALL, { allergens: ["wheat", "gluten"], mayContain: ["soy", "dairy"], categories: ["gluten"] }), S("corn-tortilla", "carb", "whole", 26, ALL, { default: true }),
  S("whole-wheat-bread", "carb", "whole", 32, ALL, { allergens: ["wheat", "gluten"], mayContain: ["soy", "dairy"], categories: ["gluten"], default: true }), S("blueberries", "carb", "cup", 148, ALL, { default: true }),
  S("broccoli-cooked", "carb", "cup", 156, ALL, { default: true }), S("green-beans-cooked", "carb", "cup", 125, ALL, { default: true }),
  S("spinach-cooked", "carb", "cup", 180, ALL, { default: true }), S("olive-oil", "fat", "tbsp", 13.5, ALL, { default: true }),
  S("avocado-oil", "fat", "tbsp", 13.5, ALL, { default: true }), S("avocado", "fat", "cup", 150, ALL, { default: true }),
  S("peanut-butter", "fat", "tbsp", 16, ALL, { allergens: ["peanut"], mayContain: ["tree-nut"], default: true }), S("almonds", "fat", "oz", 28.35, ALL, { allergens: ["tree-nut"], mayContain: ["peanut"], default: true }),
  S("pumpkin-seeds", "fat", "oz", 28.35, ALL, { mayContain: ["tree-nut", "peanut"], default: true }), S("butter", "fat", "tbsp", 14.2, ANI, { allergens: ["dairy"] }),
];

const ofRole = (choices: readonly Starter[], role: FoodRole) => choices.filter((i) => i.role === role);
export const starterForName = (name: string) => STARTERS.find((i) => dbFood(i.id)?.name.toLowerCase() === name.toLowerCase());
export const starterPortionGrams = (name: string, unit: FoodUnit) => { const i = starterForName(name); return i?.unit === unit ? i.grams : null; };
export const dietStyle = (flags: readonly string[]): DietStyle =>
  flags.includes("vegan") ? "vegan" : flags.includes("vegetarian") ? "vegetarian" : flags.includes("pescatarian") ? "pescatarian" : "omnivore";
export const starterDefaultIds = (choices: readonly Starter[]) => choices.filter((i) => i.default).map((i) => i.id);
export const starterRoleRequirement = (role: FoodRole, choices: readonly Starter[]) => Math.min(2, ofRole(choices, role).length);
export const starterShortRoles = (choices: readonly Starter[]) => ROLES.filter((r) => ofRole(choices, r).length < 2);

export function starterPolicyInputs(flags: readonly string[], profile: Profile, instances: readonly ProfileInstance[], asOf: Date): { profile: ConstraintProfile; preferenceFlags: LegacyPreferenceFlag[] } {
  const pref = new Set(LEGACY_PREFERENCE_FLAGS.filter((f) => flags.includes(f)));
  for (const inst of instances) {
    if (inst.profileId === "legacy_no_pork") pref.add("no_pork");
    else if (inst.profileId === "legacy_no_beef") pref.add("no_beef");
  }
  const rules = instances.filter((i) => i.derivedFromFlag !== true && i.profileId !== "legacy_no_pork" && i.profileId !== "legacy_no_beef");
  return {
    preferenceFlags: LEGACY_PREFERENCE_FLAGS.filter((f) => pref.has(f)),
    profile: {
      avoid_allergens: profile.avoid_allergens, avoid_food_ref_ids: profile.avoid_food_ref_ids,
      banned_categories: profile.banned_categories, conditions: profile.conditions,
      ...(profile.custom_rules === undefined ? {} : { custom_rules: profile.custom_rules }),
      profileIds: instances.map((i) => i.profileId), profileRules: activeHardRulesFor(rules, asOf),
    },
  };
}

function starterRuleHit(item: Starter, flags: readonly string[], profile: Profile, instances: readonly ProfileInstance[], asOf: Date): StarterRuleHit | null {
  const food = dbFood(item.id);
  if (!food) return { rule: "the bundled food list", verdict: "unverified" };
  if (profile.avoid_food_ref_ids.length > 0) return { rule: "Avoid list", verdict: "unverified" };
  const { profile: constraint, preferenceFlags } = starterPolicyInputs(flags, profile, instances, asOf);
  const refId = `starter:${item.id}`;
  const facts = starterSuggestionEvidence(item, {
    allergenTags: [], allergenEvidence: {}, checkedAllergens: [], ingredientsText: null, ingredientsTextIsLabel: false,
    foodName: food.name, foodBrand: null, packaged: false, policyCategories: null, facets: {}, noCook: null,
    onEatsList: false, onAvoidList: false, role: item.role,
  }, { denyOnly: true });
  const v = suggestionItemsVerdict(
    [{ foodRefId: refId, catalogFoodRevisionId: null, verdict: "allowed" }],
    { status: "ready", preferenceFlags, byIdentity: { [suggestionFoodIdentity({ foodRefId: refId, catalogFoodRevisionId: null })]: facts } },
    constraint, false,
  );
  const banned = constraint.banned_categories.map((key) => key.trim().toLowerCase());
  const violates = v.outcome === "blocked" || item.categories?.some((key) => banned.includes(key)); // the starter's own list always counts against it
  return v.outcome === "allowed" && !violates ? null : { rule: "food rules", verdict: violates ? "violates" : "unverified" };
}

export const starterRuleHits = (flags: readonly string[], profile: Profile, instances: readonly ProfileInstance[] = [], asOf: Date = new Date()) => {
  const style = dietStyle(flags);
  return new Map(STARTERS.map((i) => [i.id, i.diets.includes(style) ? starterRuleHit(i, flags, profile, instances, asOf) : { rule: "diet", verdict: "violates" as const }]));
};
export const starterChoices = (flags: readonly string[], profile: Profile, instances: readonly ProfileInstance[] = [], asOf: Date = new Date()) => {
  const hits = starterRuleHits(flags, profile, instances, asOf);
  return STARTERS.filter((i) => hits.get(i.id) === null);
};
export const starterExclusionReason = (item: Starter, profile: Profile, instances: readonly ProfileInstance[], asOf: Date = new Date(), flags: readonly string[] = []) =>
  starterRuleHit(item, flags, profile, instances, asOf);
export const starterExcludedByCurrentRules = (item: Starter, profile: Profile, instances: readonly ProfileInstance[], asOf: Date = new Date(), flags: readonly string[] = []) =>
  starterExclusionReason(item, profile, instances, asOf, flags) !== null;

export function initialStarterSelection(
  flags: readonly string[], profile: Profile, prefsText: string,
  instances: readonly ProfileInstance[] = [], existingFoods: readonly Food[] = [], options: InitialStarterOptions = {},
): Record<string, StarterMark> {
  const choices = starterChoices(flags, profile, instances);
  const marks: Record<string, StarterMark> = (options.preselectDefaults ?? true) ? Object.fromEntries(starterDefaultIds(choices).map((id) => [id, "eats"])) : {};
  const allowed = new Set(choices.map((i) => i.id));
  for (const [id, status] of mentionedFoodChoices(prefsText, STARTERS)) if (status === "avoid" || allowed.has(id)) marks[id] = status;
  for (const food of [...existingFoods].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))) {
    const item = starterForName(food.name);
    if (!item) continue;
    if (food.status === "eats" && !allowed.has(item.id)) delete marks[item.id]; else marks[item.id] = food.status;
  }
  return marks;
}

export function starterFillShortRoles(
  choices: readonly Starter[], marks: Readonly<Record<string, StarterMark>>,
  need: number | Partial<Record<FoodRole, number>> = 2, skip: ReadonlySet<string> = new Set(),
  order?: (open: Starter[], choices: readonly Starter[], marks: Readonly<Record<string, StarterMark>>) => Starter[],
): string[] {
  const added: string[] = [];
  for (const role of ROLES) {
    const target = Math.max(2, typeof need === "number" ? need : need[role] ?? 2);
    const list = ofRole(choices, role);
    const have = list.filter((i) => marks[i.id] === "eats").length;
    const open = list.filter((i) => !skip.has(i.id) && (marks[i.id] === undefined || marks[i.id] === "neutral"));
    const byDefault = [...open.filter((i) => i.default), ...open.filter((i) => !i.default)];
    added.push(...(order ? order(byDefault, choices, marks) : byDefault).slice(0, Math.max(0, target - have)).map((i) => i.id));
  }
  return added;
}

export const starterSelectionValid = (ids: readonly string[], choices: readonly Starter[]) => {
  const selected = new Set(ids);
  return ROLES.every((r) => ofRole(choices, r).filter((i) => selected.has(i.id)).length >= starterRoleRequirement(r, choices));
};

export function starterSelectionProblem(
  ids: readonly string[], flags: readonly string[], profile: Profile, instances: readonly ProfileInstance[] = [], asOf: Date = new Date(),
): StarterSelectionProblem | null {
  const hits = starterRuleHits(flags, profile, instances, asOf);
  const choices = STARTERS.filter((i) => hits.get(i.id) === null);
  if (starterSelectionValid(ids, choices)) return null;
  for (const id of ids) {
    const hit = hits.get(id), name = dbFood(id)?.name;
    if (hit && name && hit.rule !== "diet") return { kind: "rule", foodName: name, rule: hit.rule, verdict: hit.verdict };
  }
  const selected = new Set(ids);
  for (const role of ROLES) {
    const need = starterRoleRequirement(role, choices), have = ofRole(choices, role).filter((i) => selected.has(i.id)).length;
    if (have < need) return { kind: "floor", role, need, have };
  }
  return null;
}

export const starterProblemMessage = (p: StarterSelectionProblem) => p.kind === "floor"
  ? `Pick ${p.need} ${ROLE_WORDS[p.role]} in Foods to finish.`
  : p.verdict === "violates"
    ? `${p.foodName} doesn't fit your ${p.rule}. Go back to Foods, take it off, and pick again.`
    : `We can't confirm ${p.foodName} fits your ${p.rule}. Go back to Foods, take it off, and pick again.`;

export function starterFood(id: string, status: FoodStatus): Food {
  const item = STARTERS.find((c) => c.id === id), db = dbFood(id);
  if (!item || !db) throw new Error(`Unknown starter food: ${id}`);
  const f = item.grams / 100;
  return { id: `starter:${id}`, name: db.name, role: item.role, unit: item.unit, perUnit: { protein: db.per100g.protein * f, carbs: db.per100g.carbs * f, fat: db.per100g.fat * f }, status, updatedAt: new Date(0).toISOString() };
}

export function mentionedFoodChoices(text: string, choices: readonly Starter[]): Map<string, "eats" | "avoid"> {
  const found = new Map<string, "eats" | "avoid">();
  const clauses = text.toLowerCase().split(/[,.;]|\band\b/);
  for (const item of choices) {
    const name = dbFood(item.id)?.name.toLowerCase();
    if (!name) continue;
    const aliases = [name, name.split(",")[0], item.id.replace(/-(cooked|roasted|with-skin)$/, "").replaceAll("-", " ")];
    for (const clause of clauses) {
      for (const alias of aliases) {
        if (alias.length < 4 || !clause.includes(alias)) continue;
        const at = clause.indexOf(alias);
        const before = clause.slice(Math.max(0, at - 40), at);
        const after = clause.slice(at + alias.length, at + alias.length + 28);
        const avoid = /\b(don'?t|do not)\s+(?:eat|like)\s+(?:\w+\s+){0,2}$/.test(before) || /\b(allergic to|avoid|hate)\s+(?:\w+\s+){0,2}$/.test(before)
          || /\bno\s+(?:\w+\s+)?$/.test(before) || /^\s+(?:\w+\s+){0,2}(?:hate|avoid)\b/.test(after);
        const eat = /\b(love|like|more|eat)\s+(?:\w+\s+){0,2}$/.test(before) || /^\s+(?:\w+\s+){0,2}(?:love|like)\b/.test(after);
        if (avoid) found.set(item.id, "avoid"); else if (eat && found.get(item.id) !== "avoid") found.set(item.id, "eats");
        break;
      }
    }
  }
  return found;
}
