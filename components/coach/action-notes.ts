import { USED_BEFORE } from "@/lib/coach/apply-shared";
import { NUTRITION_UNCHECKED_COPY } from "@/lib/nutrition-display";
export type CoachActionStatus = "proposed" | "pending" | "applied" | "failed" | "undoing" | "undone" | "dismissed";
export const ALREADY_UNDONE_COPY = "This was already undone.";
export const appliedLabel = (notices: readonly string[]) => (notices.includes(USED_BEFORE) ? "Done before" : "Done");
export function actionCardNotes(args: {
  status: CoachActionStatus; already: boolean; reason?: string; notices: readonly string[]; nutritionUnchecked: boolean;
}): string[] {
  const why = args.reason ? [args.reason] : [];
  if (args.status === "proposed") return [...why, "Nothing has changed yet."];
  if (args.status === "dismissed") return [...why, "Nothing was changed."];
  if (args.status === "applied") return [...args.notices, ...(args.nutritionUnchecked ? [NUTRITION_UNCHECKED_COPY] : [])];
  return args.status === "undone" && (args.already || args.reason) ? [args.reason ?? ALREADY_UNDONE_COPY] : [];
}
