import type { CoachAction } from "@/lib/coach/actions";
import { favorRefusedLine } from "@/lib/coach/actions/confirm";
import { groundNamedFood } from "@/lib/coach/actions/ground-kit";
import type { FoodHit } from "@/lib/coach/executors";
import { judgePlanFood, withJudgement, type PlanPolicyOptions } from "@/lib/coach/plan-item-policy";
import { loadSuggestionEvidence, type SuggestionEvidence } from "@/lib/coach/suggest-policy";
import { suggestionFoodIdentity } from "@/lib/coach/suggest-verdict";
import { allergenFacts } from "@/lib/coach/policy";
import { evaluatePolicy, type ConstraintProfile } from "@/lib/policy/constraints";
import { profileRuleFacets } from "@/lib/policy/profiles/account-rules";

type EatsMark = Extract<CoachAction, { kind: "add_to_eats" }>;
const withoutAvoidMark = (evidence: SuggestionEvidence, identity: string): SuggestionEvidence => {
  const facts = evidence.byIdentity[identity];
  return facts ? { ...evidence, byIdentity: { ...evidence.byIdentity, [identity]: { ...facts, onAvoidList: false } } } : evidence;
};
export const favorUncheckedLine = (name: string) => `I couldn't check ${name} against your food rules, so I didn't mark it Favored. Try again in a moment.`;
const provenBlock = (mark: EatsMark, hit: FoodHit | undefined, evidence: SuggestionEvidence, otherRules: ConstraintProfile) =>
  evaluatePolicy(otherRules, {
    foodRefId: mark.foodRefId, foodName: mark.name, profileRules: otherRules.profileRules,
    preferenceFlags: evidence.preferenceFlags, allergenTags: hit?.allergenTags ?? null, ...allergenFacts(hit),
    category: hit?.category ?? null, rowRead: hit?.rowRead, onEatsList: false, onAvoidList: false,
  }).verdict === "blocked";

/** Full rule check for `add_to_eats` with Avoid evaluated separately (F-119). */
export async function judgeEatsMarks(
  userId: string, actions: readonly CoachAction[], profile: ConstraintProfile,
  options: PlanPolicyOptions = {}, hits: ReadonlyMap<string, FoodHit> = new Map(),
): Promise<{ actions: CoachAction[]; refusals: string[]; unchecked: ReadonlySet<string> }> {
  const marks = actions.filter((a): a is EatsMark => a.kind === "add_to_eats"), unchecked = new Set<string>();
  if (marks.length === 0) return { actions: [...actions], refusals: [], unchecked };
  const evidence = options.evidence ?? await (options.evidencePort ?? loadSuggestionEvidence)(userId, marks, { needsNoCook: false, facets: profileRuleFacets(profile.profileRules) });
  const otherRules = { ...profile, avoid_food_ref_ids: [] }, kept: CoachAction[] = [], refusals: string[] = [];
  for (const action of actions) {
    if (action.kind !== "add_to_eats") { kept.push(action); continue; }
    const identity = suggestionFoodIdentity(action), hit = hits.get(action.actionId);
    const facts = evidence.status === "ready" ? evidence.byIdentity[identity] : undefined;
    const onAvoid = profile.avoid_food_ref_ids.includes(action.foodRefId) || hit?.prefStatus === "avoid" || facts?.onAvoidList === true;
    const judged = judgePlanFood({ ...action, verdict: action.verdict === "blocked" ? "unverified" : action.verdict }, withoutAvoidMark(evidence, identity), otherRules);
    if (judged.verdict === "blocked" || (facts !== undefined && action.verdict === "blocked" && !onAvoid) || provenBlock(action, hit, evidence, otherRules)) {
      refusals.push(favorRefusedLine(action.name)); continue;
    }
    if (facts === undefined) { unchecked.add(action.actionId); refusals.push(favorUncheckedLine(action.name)); continue; }
    kept.push(onAvoid ? withJudgement(action, { verdict: "blocked" }) : withJudgement(action, judged));
  }
  return { actions: kept, refusals, unchecked };
}
const KNOWN_HITS = { searchFoods: async () => [], newActionId: () => "" };
export async function withFavorClearance(
  userId: string, hits: readonly FoodHit[], profile: ConstraintProfile | null, options: PlanPolicyOptions = {},
): Promise<FoodHit[]> {
  if (profile === null) return [...hits];
  const marks = (await Promise.all(hits.map(async (hit, i): Promise<EatsMark[]> => {
    const food = await groundNamedFood(userId, hit.name, null, profile, KNOWN_HITS, hit);
    return food ? [{ ...food, kind: "add_to_eats", actionId: String(i), flagged: [] }] : [];
  }))).flat();
  const judged = await judgeEatsMarks(userId, marks, profile, options, new Map(hits.map((h, i) => [String(i), h])));
  const verdicts = new Map(judged.actions.map((a) => [a.actionId, (a as EatsMark).verdict]));
  return hits.map((hit, i) => {
    if (!hit.foodRefId || judged.unchecked.has(String(i))) return hit;
    const v = verdicts.get(String(i));
    return { ...hit, favor: v === undefined ? "refused" : v === "blocked" ? "avoid" : hit.unverified ? "unverified" : v };
  });
}
