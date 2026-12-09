/**
 * Whether a Favored mark (`add_to_eats`) is cleared (owner decision 2026-12-08, features.md F-119).
 *
 * Grounding judges a food with a pre-check that does not read diet flags, confirmed profile rules or
 * the human-food check (lib/coach/plan-item-policy.ts). A Favored mark gets the full pass a plan
 * food gets, judgePlanFood over the same cache-only evidence, so its verdict is what the gate
 * (lib/coach/actions/confirm.ts) reads. The account's own Avoid mark is judged apart, because the
 * user may lift it:
 *
 * - blocked by any other rule, or not human food → refused here, on the server, with a reason. A
 *   Confirm never overrides it;
 * - on the user's Avoid list → `blocked`: a proposal the user may confirm (it takes the mark off);
 * - a rule the evidence cannot settle, evidence that could not be read, or a grounded block this
 *   pass cannot re-read → `unverified`: a proposal;
 * - cleared → `allowed`: applied at once, with Undo.
 */
import type { CoachAction } from "@/lib/coach/actions";
import { judgePlanFood, withJudgement, type PlanPolicyOptions } from "@/lib/coach/plan-item-policy";
import { loadSuggestionEvidence, type SuggestionEvidence } from "@/lib/coach/suggest-policy";
import { suggestionFoodIdentity } from "@/lib/coach/suggest-verdict";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { profileRuleFacets } from "@/lib/policy/profiles/account-rules";

type EatsMark = Extract<CoachAction, { kind: "add_to_eats" }>;

/** The evidence with this food's own Avoid mark set aside, so every other rule is judged alone. */
function withoutAvoidMark(evidence: SuggestionEvidence, identity: string): SuggestionEvidence {
  const facts = evidence.byIdentity[identity];
  return facts ? { ...evidence, byIdentity: { ...evidence.byIdentity,
    [identity]: { ...facts, onAvoidList: false } } } : evidence;
}

export async function judgeEatsMarks(
  userId: string, actions: readonly CoachAction[], profile: ConstraintProfile,
  options: PlanPolicyOptions = {},
): Promise<{ actions: CoachAction[]; refusals: string[] }> {
  const marks = actions.filter((action): action is EatsMark => action.kind === "add_to_eats");
  if (marks.length === 0) return { actions: [...actions], refusals: [] };
  const evidence = options.evidence ?? await (options.evidencePort ?? loadSuggestionEvidence)(
    userId, marks, { needsNoCook: false, facets: profileRuleFacets(profile.profileRules) },
  );
  const otherRules = { ...profile, avoid_food_ref_ids: [] };
  const kept: CoachAction[] = [];
  const refusals: string[] = [];
  for (const action of actions) {
    if (action.kind !== "add_to_eats") {
      kept.push(action);
      continue;
    }
    const identity = suggestionFoodIdentity(action);
    const onAvoid = profile.avoid_food_ref_ids.includes(action.foodRefId)
      || (evidence.status === "ready" && evidence.byIdentity[identity]?.onAvoidList === true);
    // A grounded block is re-judged without the Avoid mark; it never comes back `allowed`.
    const judged = judgePlanFood({ ...action, verdict: action.verdict === "blocked" ? "unverified" : action.verdict },
      withoutAvoidMark(evidence, identity), otherRules);
    if (judged.verdict === "blocked") {
      refusals.push(`I didn't mark ${action.name} Favored — it goes against your food rules.`);
      continue;
    }
    kept.push(onAvoid ? withJudgement(action, { verdict: "blocked" }) : withJudgement(action, judged));
  }
  return { actions: kept, refusals };
}
