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
 * - a rule the evidence cannot settle → `unverified`: a proposal;
 * - cleared → `allowed`: applied at once, with Undo;
 * - evidence that could not be read → no clearance, so no Confirm either. The account's diet flags
 *   come with that evidence, so nobody knows which rule the Confirm would override. A block the name,
 *   the hit's own facts or a confirmed profile rule already proves stays refused.
 */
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

/** The evidence with this food's own Avoid mark set aside, so every other rule is judged alone. */
function withoutAvoidMark(evidence: SuggestionEvidence, identity: string): SuggestionEvidence {
  const facts = evidence.byIdentity[identity];
  return facts ? { ...evidence, byIdentity: { ...evidence.byIdentity,
    [identity]: { ...facts, onAvoidList: false } } } : evidence;
}

/** Refused for want of evidence, not by a rule: asking again may clear it. */
export const favorUncheckedLine = (name: string): string =>
  `I couldn't check ${name} against your food rules, so I didn't mark it Favored. Try again in a moment.`;

/** Blocked by what is already in hand, the Avoid mark set aside: the name, the profile rules, the hit. */
function provenBlock(mark: EatsMark, hit: FoodHit | undefined, evidence: SuggestionEvidence,
  otherRules: ConstraintProfile): boolean {
  return evaluatePolicy(otherRules, {
    foodRefId: mark.foodRefId, foodName: mark.name, profileRules: otherRules.profileRules,
    preferenceFlags: evidence.preferenceFlags, allergenTags: hit?.allergenTags ?? null, ...allergenFacts(hit),
    category: hit?.category ?? null, rowRead: hit?.rowRead, onEatsList: false, onAvoidList: false,
  }).verdict === "blocked";
}

/** `hits`: the search rows the marks came from, by action id, when the caller still holds them. */
export async function judgeEatsMarks(
  userId: string, actions: readonly CoachAction[], profile: ConstraintProfile,
  options: PlanPolicyOptions = {}, hits: ReadonlyMap<string, FoodHit> = new Map(),
): Promise<{ actions: CoachAction[]; refusals: string[]; unchecked: ReadonlySet<string> }> {
  const marks = actions.filter((action): action is EatsMark => action.kind === "add_to_eats");
  const unchecked = new Set<string>();
  if (marks.length === 0) return { actions: [...actions], refusals: [], unchecked };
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
    const hit = hits.get(action.actionId);
    const facts = evidence.status === "ready" ? evidence.byIdentity[identity] : undefined;
    const onAvoid = profile.avoid_food_ref_ids.includes(action.foodRefId)
      || hit?.prefStatus === "avoid" || facts?.onAvoidList === true;
    // Judged again without the Avoid mark; a food grounding blocked never comes back `allowed`.
    const judged = judgePlanFood({ ...action, verdict: action.verdict === "blocked" ? "unverified" : action.verdict },
      withoutAvoidMark(evidence, identity), otherRules);
    // With its evidence read and no Avoid mark, a grounded block is some other rule's.
    const otherBlock = facts !== undefined && action.verdict === "blocked" && !onAvoid;
    if (judged.verdict === "blocked" || otherBlock || provenBlock(action, hit, evidence, otherRules)) {
      refusals.push(favorRefusedLine(action.name));
      continue;
    }
    if (facts === undefined) {
      unchecked.add(action.actionId);
      refusals.push(favorUncheckedLine(action.name));
      continue;
    }
    kept.push(onAvoid ? withJudgement(action, { verdict: "blocked" }) : withJudgement(action, judged));
  }
  return { actions: kept, refusals, unchecked };
}

/** Every hit is already grounded by the search, so grounding reads nothing more. */
const KNOWN_HITS = { searchFoods: async () => [], newActionId: () => "" };

/**
 * The same gate for the search card's Favor button (JG-001): each hit is grounded as the
 * `add_to_eats` action it would become and judged above, so the card and the action cannot differ.
 * - `allowed`: one tap marks it;
 * - `avoid` / `unverified`: the tap becomes a proposal with Confirm;
 * - `refused`: another rule blocks it, and no Confirm is offered.
 * A profile or evidence that could not be read gives no clearance at all, so the card offers no
 * Confirm: nobody knows which rule that Confirm would override.
 */
export async function withFavorClearance(
  userId: string, hits: readonly FoodHit[], profile: ConstraintProfile | null,
  options: PlanPolicyOptions = {},
): Promise<FoodHit[]> {
  if (profile === null) return [...hits];
  const marks = (await Promise.all(hits.map(async (hit, index): Promise<EatsMark[]> => {
    const food = await groundNamedFood(userId, hit.name, null, profile, KNOWN_HITS, hit);
    return food ? [{ ...food, kind: "add_to_eats", actionId: String(index), flagged: [] }] : [];
  }))).flat();
  const judged = await judgeEatsMarks(userId, marks, profile, options,
    new Map(hits.map((hit, index) => [String(index), hit])));
  const verdicts = new Map(judged.actions.map((action) => [action.actionId, (action as EatsMark).verdict]));
  return hits.map((hit, index) => {
    if (!hit.foodRefId || judged.unchecked.has(String(index))) return hit;
    const verdict = verdicts.get(String(index));
    return { ...hit, favor: verdict === undefined ? "refused" : verdict === "blocked" ? "avoid" : verdict };
  });
}
