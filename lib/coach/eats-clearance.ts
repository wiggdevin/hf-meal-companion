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
import { favorRefusedLine } from "@/lib/coach/actions/confirm";
import { groundNamedFood } from "@/lib/coach/actions/ground-kit";
import type { FoodHit } from "@/lib/coach/executors";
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
      refusals.push(favorRefusedLine(action.name));
      continue;
    }
    kept.push(onAvoid ? withJudgement(action, { verdict: "blocked" }) : withJudgement(action, judged));
  }
  return { actions: kept, refusals };
}

/**
 * The same gate for the search card's Favor button (JG-001): each hit is grounded as the
 * `add_to_eats` action it would become and judged above, so the card and the action cannot differ.
 * - `allowed`: one tap marks it;
 * - `avoid` / `unverified`: the tap becomes a proposal with Confirm;
 * - `refused`: another rule blocks it, and no Confirm is offered.
 * A profile that could not be read gives no clearance at all, so the card offers no Confirm: nobody
 * knows which rule that Confirm would override.
 */
export type FavorClearance = "allowed" | "avoid" | "unverified" | "refused";

/** Every hit is already grounded by the search, so grounding reads nothing more. */
const KNOWN_HITS = { searchFoods: async () => [], newActionId: () => "" };

export async function withFavorClearance(
  userId: string, hits: readonly FoodHit[], profile: ConstraintProfile | null,
  options: PlanPolicyOptions = {},
): Promise<FoodHit[]> {
  if (profile === null) return [...hits];
  const marks = (await Promise.all(hits.map(async (hit, index): Promise<EatsMark[]> => {
    const food = await groundNamedFood(userId, hit.name, null, profile, KNOWN_HITS, hit);
    return food ? [{ ...food, kind: "add_to_eats", actionId: String(index), flagged: [] }] : [];
  }))).flat();
  const judged = await judgeEatsMarks(userId, marks, profile, options);
  const verdicts = new Map(judged.actions.map((action) => [action.actionId, (action as EatsMark).verdict]));
  return hits.map((hit, index) => {
    if (!hit.foodRefId) return hit;
    const verdict = verdicts.get(String(index));
    return { ...hit, favor: verdict === undefined ? "refused"
      : verdict === "blocked" || hit.prefStatus === "avoid" ? "avoid" : verdict };
  });
}
