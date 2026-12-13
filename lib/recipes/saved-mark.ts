"use client";
/**
 * The mark under a "saved", "placed" or "logged" confirmation (JA-014). The write's own answer carries
 * it; once the food rules move it is Checking, and the saved selection is read again (an eaten slot has
 * no verdict there, so its recipe is; always a GET: the write is never repeated) until an answer
 * judged under the phone's rules lands. An Avoid on this phone holds over every answer.
 */
import { useCallback, useEffect, useState } from "react";
import { RECIPE_UNCHECKED } from "@/lib/foods/rule-marks";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import type { AvoidLine } from "@/lib/recipes/local-avoid";
import { localAvoidMark, phoneRulesKey, useRecipeReader, useRecipeRuleInputs,
  verdictNow } from "@/lib/recipes/recipe-freshness";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { RuleMark } from "@/lib/types";

/** `inputs`: `recipeRuleInputs()` before the write's preview started. */
export type SavedPlan = { id: string | undefined; date: string; ruleMark: RuleMark | null; inputs: string;
  /** What to read again in place of the saved selection. */
  reread?: (signal: AbortSignal) => Promise<Row> };

type Row = Pick<AcceptedRecipeSelection, "ruleMark" | "ruleMarkRulesKey"> | undefined;
/** A selection that is gone, or eaten since, has no verdict to wait for. */
const judgedNow = (row: Row) => row?.ruleMark === undefined || row.ruleMarkRulesKey === phoneRulesKey();

export function useSavedPlanMark(saved: SavedPlan | null, lines: readonly AvoidLine[]): RuleMark | null {
  const now = useRecipeRuleInputs();
  const [answer, setAnswer] = useState<{ to: SavedPlan; ruleMark: RuleMark | null; inputs: string } | null>(null);
  const { reader } = useRecipeReader<Row>({
    apply: (row, inputs) => {
      // Any other answer leaves the one before it, which the moved inputs already show as Checking.
      if (saved && judgedNow(row)) setAnswer({ to: saved, inputs, ruleMark: row?.ruleMark === undefined
        ? { verdict: "unknown", reason: RECIPE_UNCHECKED } : row.ruleMark });
    },
    judged: judgedNow, retryAsks: true,
  });
  const load = useCallback(async (signal: AbortSignal) => saved!.reread ? saved!.reread(signal)
    : (await loadAcceptedRecipeSelections(saved!.date, saved!.date)).find((row) => row.id === saved!.id), [saved]);
  // The first move asks; from then on the reader follows every later one itself.
  const moved = saved !== null && now !== "" && now !== saved.inputs;
  useEffect(() => { if (moved) void reader.read(load); }, [moved, load, reader]);
  if (!saved) return null;
  const { ruleMark, inputs } = answer?.to === saved ? answer : saved;
  return localAvoidMark(lines) ?? verdictNow(ruleMark, inputs, now) ?? null;
}
