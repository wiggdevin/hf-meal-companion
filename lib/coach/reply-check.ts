// Pure post-model policy pass executed server-side before rendering a coach reply.
import { shoppingItemNames, withoutShoppingConfirmations } from "@/lib/coach/shopping-confirmation";
import type { CoachAction } from "@/lib/coach/actions";
import { checkDraft, checkItem, type EvidenceByName, allergenFacts } from "@/lib/coach/policy";
import { withoutListMarkConfirmations } from "@/lib/coach/list-mark-confirmation";
import { reaskMessage, reaskReasonCode, type ReaskFailure } from "@/lib/coach/reask";
import type { RawSuggestion } from "@/lib/coach/turn";
import type { CoachDraft, CoachSuggestion } from "@/lib/coach/types";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { withoutLogConfirmations, type LoggedConfirmationItem } from "@/lib/coach/log-confirmation";
import { lexiconMentions, normalizeFoodText } from "@/lib/coach/reply-mentions";
import { catalogNameMatches } from "@/lib/coach/food-names";
import { occasionAt } from "@/lib/meals/occasion";
import { foodEvidenceFor, unknownFoodEvidence } from "@/lib/coach/food-evidence";
import { withoutPlanReports, type PlanRead } from "@/lib/coach/plan-report";

export type ReplyCheckInput = {
  text: string; adviceText?: string; logItems?: readonly LoggedConfirmationItem[];
  logNotices?: readonly string[]; planReads?: readonly PlanRead[];
  named: RawSuggestion[]; draft: CoachDraft | null; actions: CoachAction[];
  evidence: EvidenceByName; profile: ConstraintProfile;
  /** Whether they named this food as their own (`own-food.ts`): the answer can name it without a proven verdict. */
  own?: (name: string) => boolean;
};
export type ReplyCheckResult = {
  content: string; suggestions: CoachSuggestion[]; draft: CoachDraft | null; actions: CoachAction[];
  draftChecks: CoachSuggestion[]; textChecks: CoachSuggestion[];
  replaced?: { by: "text_check" | "reply_scan"; reasons: string[]; incomplete: boolean; held?: ReaskFailure[] };
  /** Their own foods in the answer that the food rules do not know enough about. The answer has to say so. */
  unverified?: string[];
};
export type LoggedIdentities = {
  names: Set<string>; refs: Set<string>; items?: LoggedConfirmationItem[];
  notices?: readonly string[]; listMarks?: { kind: string; name: string }[]; mealTitles?: string[];
};

export function loggedFoodIdentities(actions: readonly CoachAction[]): LoggedIdentities {
  const names = new Set<string>();
  const refs = new Set<string>();
  for (const action of actions) {
    if (action.kind !== "log_meal") continue;
    for (const item of action.items) { names.add(item.name.toLowerCase()); refs.add(item.foodRefId); }
  }
  return { names, refs };
}

export function cardEvidence(s: RawSuggestion, evidence: EvidenceByName): EvidenceByName[string] {
  const found = foodEvidenceFor(evidence, s.name);
  if (found?.ambiguous || (found?.foodRefId && s.foodRefId && found.foodRefId !== s.foodRefId)) {
    return unknownFoodEvidence(found?.onAvoidList);
  }
  return {
    foodRefId: s.foodRefId ?? found?.foodRefId ?? null,
    allergenTags: found?.allergenTags ?? null, ...allergenFacts(found), category: found?.category ?? null,
    onEatsList: found?.onEatsList ?? false, onAvoidList: found?.onAvoidList ?? false,
  };
}

export function checkReply(input: ReplyCheckInput): ReplyCheckResult {
  const { named, evidence, profile, text } = input;
  const suggestions: CoachSuggestion[] = named.map((s) => {
    const card = cardEvidence(s, evidence);
    const checked = checkItem({ ...card, name: s.name, grams: s.grams ?? null }, profile, true);
    const verdict = card.ambiguous && checked.verdict !== "blocked" ? { verdict: "unverified" as const } : checked;
    return {
      foodRefId: card.foodRefId, name: s.name, grams: s.grams ?? null,
      reason: verdict.verdict === "blocked" ? verdict.reason : null, verdict: verdict.verdict,
    };
  });

  let draft = input.draft;
  const draftChecks = draft ? checkDraft(draft, profile, evidence, true) : [];
  if (draftChecks.some((c) => c.verdict === "blocked")) draft = null;
  else if (draft) draft = { ...draft, items: draft.items.map((row, i) => ({ ...row, verdict: draftChecks[i].verdict })) };

  // Strip only bound confirmations; scan remaining prose with whole-name boundaries.
  const logItems = input.logItems ?? input.actions.flatMap((a) => a.kind === "log_meal"
    ? a.items.map((item) => ({ ...item, slot: a.slot, at: a.at, occasion: a.slot === "snack" ? "snack" : occasionAt(a.at) })) : []);
  const advice = withoutLogConfirmations(
    withoutShoppingConfirmations(withoutListMarkConfirmations(withoutPlanReports(input.adviceText ?? text, input.planReads ?? []), input.actions), input.actions),
    logItems, evidence, input.logNotices,
  );
  const prose = ` ${normalizeFoodText([advice, ...shoppingItemNames(input.actions)].join(" "))} `;
  const phrases = lexiconMentions(advice);
  const textChecks: CoachSuggestion[] = Object.entries(evidence)
    .filter(([name]) => prose.includes(` ${normalizeFoodText(name)} `) || phrases.some((p) => catalogNameMatches(name, p)))
    .flatMap(([name, found]) => {
      const verdict = checkItem({
        foodRefId: found.foodRefId, name, grams: null, allergenTags: found.allergenTags,
        ...allergenFacts(found), category: found.category, onEatsList: found.onEatsList, onAvoidList: found.onAvoidList,
      }, profile, true);
      return verdict.verdict === "blocked"
        ? [{ foodRefId: found.foodRefId, name, grams: null, reason: verdict.reason, verdict: "blocked" as const }] : [];
    });

  if (textChecks.length > 0) {
    return {
      content: reaskMessage(textChecks.map((c) => ({ name: c.name, reason: c.reason ?? null }))),
      suggestions: [], draft: null, actions: [], draftChecks, textChecks,
      replaced: { by: "text_check", reasons: textChecks.map((c) => reaskReasonCode(c.reason ?? null)), incomplete: false },
    };
  }
  return { content: text, suggestions, draft, actions: input.actions, draftChecks, textChecks };
}
