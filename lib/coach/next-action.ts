// Deterministic next-best-action chip selector; Jev only breaks equal-weight ties.
export const NEXT_ACTION_KINDS = ["log_meal", "confirm_rule", "check_label", "pick_suggestion"] as const;
export type NextActionKind = (typeof NEXT_ACTION_KINDS)[number];
export type NextActionFlags = {
  hasUnloggedMealToday: boolean; hasPendingProfileConfirmation: boolean;
  hasUncheckedLabelFood: boolean; hasSuggestionsAvailable: boolean;
};
export type NextActionCandidate = { kind: NextActionKind; label: string };
export type NextActionJevPort = (tied: readonly NextActionKind[]) => Promise<NextActionKind | null>;

const LABEL: Record<NextActionKind, string> = {
  log_meal: "Log your next meal", confirm_rule: "Confirm this rule",
  check_label: "Check a label", pick_suggestion: "Pick from your suggestions",
};
const WEIGHT: Record<NextActionKind, number> = { log_meal: 2, confirm_rule: 3, check_label: 3, pick_suggestion: 1 };
const FLAG_FOR: Record<NextActionKind, keyof NextActionFlags> = {
  log_meal: "hasUnloggedMealToday", confirm_rule: "hasPendingProfileConfirmation",
  check_label: "hasUncheckedLabelFood", pick_suggestion: "hasSuggestionsAvailable",
};

export async function nextBestAction(flags: NextActionFlags, jevChoice?: NextActionJevPort): Promise<NextActionCandidate | null> {
  const candidates = NEXT_ACTION_KINDS.filter((kind) => flags[FLAG_FOR[kind]]);
  if (!candidates.length) return null;
  const top = Math.max(...candidates.map((kind) => WEIGHT[kind]));
  const tied = candidates.filter((kind) => WEIGHT[kind] === top);
  const chosen = tied.length > 1 && jevChoice ? await jevChoice(tied).catch(() => null) : null;
  const kind = chosen && tied.includes(chosen) ? chosen : tied[0];
  return { kind, label: LABEL[kind] };
}
