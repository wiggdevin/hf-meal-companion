/** Pure check of saved plan lines and accepted recipes against the server-verified eligible set. */
import { SNAPSHOT_MAX_AGE_MS, type MealEvidence } from "@/lib/meals/snapshot";
import type { OpenWorldInputs } from "@/lib/meals/open-world";
import { focusRankingOn, type FocusState } from "@/lib/shopping/focus";
import type { FocusRanking } from "@/lib/meals/plate";
import type { Food } from "@/lib/foods";
import { sameBaseName, sameFamily } from "@/lib/foods/base-name";
import { namedRuleMark } from "@/lib/foods/rule-reason";
import { recipeVerdictEpoch } from "@/lib/foods/rules-epoch";
import { normalizePreferenceFlags } from "@/lib/profile/onboarding-state";
import type { FoodComponent, RuleMark, Settings, SlotOverride } from "@/lib/types";

export type VerifiedEligibleSet = ReadonlySet<string> & {
  readonly marks: ReadonlyMap<string, RuleMark>; readonly rulesKey: string; readonly epoch: number;
  readonly revoked: boolean; readonly meals?: MealEvidence | null; readonly open?: OpenWorldInputs;
};
export type EligibleView = { ids: ReadonlySet<string>; marks: ReadonlyMap<string, RuleMark>; epoch?: number; rulesKey?: string; blocksOnly?: true };
export const UNJUDGED_DIET_FLAGS = "unjudged-diet-flags";
export const RECIPE_RECHECK = "Checking against your updated food rules.";
export const RECIPE_UNCHECKED = "This recipe has not been checked against your current food rules.";

const freshAge = (computedAt: string, now: number) => { const age = now - Date.parse(computedAt); return Number.isFinite(age) && age <= SNAPSHOT_MAX_AGE_MS; };
const exactName = (t: string) => t.trim().toLowerCase().replace(/\s+/g, " ");
export const isVerifiedEligibleSet = (set: ReadonlySet<string>): set is VerifiedEligibleSet =>
  "rulesKey" in set && "marks" in set && "revoked" in set && "epoch" in set;
export const openWorldOf = (set: ReadonlySet<string> | undefined, now: number = Date.now()): OpenWorldInputs | undefined => {
  if (!set || !isVerifiedEligibleSet(set) || set.revoked) return undefined;
  const open = (set as { open?: OpenWorldInputs }).open;
  return open && freshAge(open.computedAt, now) ? open : undefined;
};
export const focusOf = (set: ReadonlySet<string> | undefined, date: string, now: Date = new Date()): (FocusRanking & { id: string }) | undefined =>
  set && isVerifiedEligibleSet(set) && !set.revoked ? focusRankingOn((set as { shoppingFocus?: FocusState | null }).shoppingFocus, date, now) : undefined;
export const mealEvidenceOf = (set: ReadonlySet<string> | undefined, now: number = Date.now()): MealEvidence | null | undefined => {
  if (!set || !("meals" in set)) return undefined;
  if (isVerifiedEligibleSet(set) && set.revoked) return null;
  const meals = (set as { meals?: MealEvidence | null }).meals;
  return !meals ? meals : freshAge(meals.computedAt, now) ? meals : null;
};
export const foodRulesKey = (settings: Pick<Settings, "dietPrefs">) =>
  JSON.stringify({ flags: [...normalizePreferenceFlags((settings.dietPrefs?.flags ?? []).filter((f) => typeof f === "string"))].sort() });
export function currentEligibleView(foods: Record<string, Food>, settings: Pick<Settings, "dietPrefs">, set: ReadonlySet<string> | undefined): EligibleView | undefined {
  if (!set || (isVerifiedEligibleSet(set) && (set.revoked || set.rulesKey !== foodRulesKey(settings)))) return undefined;
  const ids = new Set([...set].filter((id) => foods[id]?.status === "eats"));
  return isVerifiedEligibleSet(set) ? { ids, marks: set.marks, epoch: set.epoch, rulesKey: set.rulesKey } : { ids, marks: new Map() };
}
/** The blocks of a set that was judged without the diet choices, for showing only: it clears no food, and nothing is planned from it. */
export function knownBlocks(set: ReadonlySet<string> | undefined): EligibleView | undefined {
  if (!set || !isVerifiedEligibleSet(set) || set.revoked || set.rulesKey !== UNJUDGED_DIET_FLAGS) return undefined;
  return { blocksOnly: true, ids: new Set(), marks: new Map([...set.marks].filter(([, m]) => m.verdict === "blocked")) };
}
export const avoidMark = (name: string): RuleMark => ({ verdict: "blocked", reason: `${name} is on your Avoid list.` });
export const worstRuleMark = (marks: readonly (RuleMark | null)[]) => marks.find((m) => m?.verdict === "blocked") ?? marks.find((m) => m?.verdict === "unknown") ?? null;

function resolveFoodMatches(label: string, rawName: string, foods: Record<string, Food>, view: EligibleView | undefined) {
  const matches = Object.values(foods).filter((food) => sameBaseName(food.name, rawName));
  if (Object.values(foods).some((food) => food.status === "avoid" && sameFamily(food.name, rawName))) return { matches, mark: avoidMark(label) };
  const worst = view ? worstRuleMark(matches.map((f) => view.marks.get(f.id) ?? null)) : null;
  return { matches, mark: worst ? namedRuleMark(label, worst) : null };
}
export function componentRuleMark(component: Pick<FoodComponent, "name">, foods: Record<string, Food>, view: EligibleView | undefined, admitted?: readonly Food[]): RuleMark | null {
  const name = component.name.trim() || "This food";
  const { matches, mark } = resolveFoodMatches(name, component.name, foods, view);
  if (mark) return mark;
  if (!view || view.blocksOnly) return { verdict: "unknown", reason: `${name} has not been checked against your current food rules.` };
  const eats = matches.filter((f) => f.status === "eats");
  if (eats.length && eats.every((f) => view.ids.has(f.id))) return null;
  if (!matches.length && admitted?.some((f) => exactName(f.name) === exactName(component.name))) return null;
  return { verdict: "unknown", reason: `${name} ${matches.length ? "has not been verified against your current food rules." : "could not be checked against your food rules yet."}` };
}
export function recipeRuleMark(
  override: Pick<SlotOverride, "ruleMark" | "ruleMarkEpoch" | "ruleMarkVerdictEpoch" | "ruleMarkRulesKey" | "ruleIngredients" | "ruleAvoided">,
  foods: Record<string, Food>, view: EligibleView | undefined,
): RuleMark | null {
  const ingredients = Array.isArray(override.ruleIngredients) && override.ruleIngredients.length ? override.ruleIngredients : null;
  const live = (ingredients ?? []).map((n) => {
    const label = n.trim() || "An ingredient", { matches, mark } = resolveFoodMatches(label, n, foods, view);
    return mark ?? (view && !view.blocksOnly && matches.some((f) => f.status === "eats" && !view.ids.has(f.id)) ? { verdict: "unknown" as const, reason: `${label} has not been verified against your current food rules.` } : null);
  });
  const blocked = live.find((m) => m?.verdict === "blocked");
  if (blocked) return blocked;
  if (override.ruleAvoided !== undefined) return avoidMark(override.ruleAvoided);
  if (override.ruleMark === undefined || ingredients === null) return { verdict: "unknown", reason: RECIPE_UNCHECKED };
  // A block the server sent always shows. Only a clear answer needs a current epoch and rules key.
  if (override.ruleMark?.verdict === "blocked") return override.ruleMark;
  if (!view || view.epoch === undefined || override.ruleMarkEpoch !== view.epoch || override.ruleMarkVerdictEpoch !== recipeVerdictEpoch() || view.rulesKey === undefined || override.ruleMarkRulesKey !== view.rulesKey) {
    return { verdict: "unknown", reason: RECIPE_RECHECK };
  }
  return live.find((m) => m !== null) ?? override.ruleMark;
}
