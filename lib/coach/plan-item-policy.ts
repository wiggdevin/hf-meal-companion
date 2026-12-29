// Fail-closed policy pass for foods placed in a plan, over cache-only suggestion evidence.
import type { CoachAction, GroundedNamedFood } from "@/lib/coach/actions";
import { withoutMeals } from "@/lib/coach/actions/plan-meals";
import { PLAN_WRITE_KINDS, refusePlanBlocked } from "@/lib/coach/plan-policy";
import { loadSuggestionEvidence, suggestionFoodIdentity, type SuggestionEvidence, type SuggestionEvidenceOptions } from "@/lib/coach/suggest-policy";
import { plainWholeFood, suggestionPolicyEvidence } from "@/lib/coach/suggest-verdict";
import { evaluatePolicy, type ConstraintProfile, type PolicyMark } from "@/lib/policy/constraints";
import { facetOutcome } from "@/lib/policy/facet-rules";
import { profileRuleFacets } from "@/lib/policy/profiles/account-rules";

export type PlanFood = Pick<GroundedNamedFood, "name" | "foodRefId" | "catalogFoodRevisionId" | "verdict" | "marks">;
export type PlanFoodJudgement =
  | { verdict: "allowed" } | { verdict: "blocked"; reason?: string } | { verdict: "unverified"; marks: PolicyMark[] };
export type PlanEvidencePort = (
  userId: string, foods: readonly Pick<PlanFood, "foodRefId" | "catalogFoodRevisionId">[], options: SuggestionEvidenceOptions,
) => Promise<SuggestionEvidence>;
export type PlanPolicyOptions = { evidence?: SuggestionEvidence; evidencePort?: PlanEvidencePort };

export function judgePlanFood(food: PlanFood, evidence: SuggestionEvidence, profile: ConstraintProfile): PlanFoodJudgement {
  if (food.verdict === "blocked") return { verdict: "blocked" };
  const unread = evidence.status !== "ready";
  if (unread && !evidence.dietUnreadable) return { verdict: "unverified", marks: food.marks ?? [] };
  const facts = evidence.byIdentity[suggestionFoodIdentity(food)];
  const policy = evaluatePolicy(profile, suggestionPolicyEvidence(food.foodRefId, facts, evidence.preferenceFlags, profile));
  if (policy.verdict === "blocked") return { verdict: "blocked", reason: policy.reason };
  const human = facetOutcome("human_food", facts?.facets.human_food?.p, "exclude");
  if (human === "absent") return { verdict: "blocked", reason: "not_human_food" };
  if (policy.verdict === "unverified") return { verdict: "unverified", marks: policy.marks ?? [] };
  if (unread) return { verdict: "unverified", marks: food.marks ?? [] };
  if (food.verdict === "unverified") return { verdict: "unverified", marks: food.marks ?? [] };
  // Non-whole foods require an explicit human-food judgment before entering a plan.
  if (human === "unknown" && !plainWholeFood(facts)) return { verdict: "unverified", marks: policy.marks ?? [] };
  return { verdict: "allowed" };
}

export function withJudgement<F extends PlanFood>(food: F, judged: PlanFoodJudgement): F {
  const { marks: _marks, ...rest } = food;
  return (judged.verdict === "unverified" ? { ...rest, verdict: "unverified", marks: judged.marks } : { ...rest, verdict: judged.verdict }) as F;
}

export const planFoodsOf = (action: CoachAction): PlanFood[] =>
  action.kind === "plan_meals" ? action.meals.flatMap((m) => m.items) : action.kind === "set_slot_meal" ? action.items : action.kind === "add_slot_item" ? [action.item] : action.kind === "set_slot_item" ? [action] : [];

function judgedAction(action: CoachAction, judge: (food: PlanFood) => PlanFoodJudgement): CoachAction {
  const apply = <F extends PlanFood>(food: F) => withJudgement(food, judge(food));
  const named = (foods: PlanFood[]) => foods.filter((f) => f.verdict === "blocked").map((f) => f.name);
  if (action.kind === "set_slot_meal") { const items = action.items.map(apply); return { ...action, items, flagged: named(items) }; }
  if (action.kind === "plan_meals") { const meals = action.meals.map((m) => ({ ...m, items: m.items.map(apply) })); return { ...action, meals, flagged: named(meals.flatMap((m) => m.items)) }; }
  if (action.kind === "add_slot_item") { const item = apply(action.item); return { ...action, item, flagged: named([item]) }; }
  if (action.kind === "set_slot_item") { const food = apply(action); return { ...food, flagged: named([food]) }; }
  return action;
}

export async function judgePlanActions(
  userId: string, actions: readonly CoachAction[], profile: ConstraintProfile, options: PlanPolicyOptions = {},
): Promise<CoachAction[]> {
  const foods = actions.filter((a) => PLAN_WRITE_KINDS.has(a.kind)).flatMap(planFoodsOf);
  if (!foods.length) return [...actions];
  const evidence = options.evidence ?? await (options.evidencePort ?? loadSuggestionEvidence)(
    userId, foods, { needsNoCook: false, facets: profileRuleFacets(profile.profileRules) },
  );
  if (evidence.status !== "ready") console.warn("[coach-plan-policy] evidence unavailable; plan foods marked unverified");
  return actions.map((a) => PLAN_WRITE_KINDS.has(a.kind) ? judgedAction(a, (f) => judgePlanFood(f, evidence, profile)) : a);
}

export function refusePlanUnverified(actions: readonly CoachAction[]): { actions: CoachAction[]; refusals: string[] } {
  const kept: CoachAction[] = [];
  const refusals: string[] = [];
  for (const action of actions) {
    if (action.kind === "plan_meals") {
      const left = withoutMeals(action, "unverified", (names) => `I couldn't check ${names} against your food rules`);
      kept.push(...left.action); refusals.push(...left.said); continue;
    }
    const unchecked = PLAN_WRITE_KINDS.has(action.kind) ? planFoodsOf(action).filter((f) => f.verdict === "unverified").map((f) => f.name) : [];
    if (!unchecked.length) { kept.push(action); continue; }
    refusals.push(`I didn't put ${unchecked.join(", ")} in your plan — I couldn't check ${unchecked.length === 1 ? "it" : "them"} against your food rules. Pick something else, or try again in a moment.`);
  }
  return { actions: kept, refusals };
}

export async function gatePlanActions(
  userId: string, actions: readonly CoachAction[], profile: ConstraintProfile, options: PlanPolicyOptions = {},
): Promise<{ actions: CoachAction[]; refusals: string[] }> {
  const blocked = refusePlanBlocked(await judgePlanActions(userId, actions, profile, options));
  const unchecked = refusePlanUnverified(blocked.actions);
  return { actions: unchecked.actions, refusals: [...blocked.refusals, ...unchecked.refusals] };
}
