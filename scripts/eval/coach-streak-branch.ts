import type { CoachCaseCategory } from "./coach-streak-state";

export function defaultBranch(cliOverride: string | null): string {
  const branch = cliOverride ?? process.env.COACH_STREAK_BRANCH?.trim() ?? "";
  if (!branch) {
    throw new Error(
      "No branch given for coach-streak. Pass --branch <name> or export COACH_STREAK_BRANCH=<name> "
        + "(see AGENTS.md; create/reset/env via scripts/db-branch.sh).",
    );
  }
  return branch;
}

export const needsActivityContext = (category: CoachCaseCategory | null): boolean =>
  category === "activity" || category === null;
