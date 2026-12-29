"use client";
import { useCallback, useEffect, useState } from "react";
import { RECIPE_UNCHECKED } from "@/lib/foods/rule-marks";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import type { AvoidLine } from "@/lib/recipes/local-avoid";
import { localAvoidMark, phoneRulesKey, useRecipeReader, useRecipeRuleInputs, verdictNow } from "@/lib/recipes/recipe-freshness";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { RuleMark } from "@/lib/types";

type Row = Pick<AcceptedRecipeSelection, "ruleMark" | "ruleMarkRulesKey"> | undefined;
export type SavedPlan = {
  id: string | undefined; date: string; ruleMark: RuleMark | null; inputs: string;
  reread?: (signal: AbortSignal) => Promise<Row>;
};
const judgedNow = (row: Row) => row?.ruleMark === undefined || row.ruleMarkRulesKey === phoneRulesKey();

export function useSavedPlanMark(saved: SavedPlan | null, lines: readonly AvoidLine[]): RuleMark | null {
  const now = useRecipeRuleInputs();
  const [answer, setAnswer] = useState<{ to: SavedPlan; ruleMark: RuleMark | null; inputs: string } | null>(null);
  const { reader } = useRecipeReader<Row>({
    apply: (row, inputs) => {
      // A block shows whatever key it came with. The reader still asks again until the answer is judged.
      if (saved && (judgedNow(row) || row?.ruleMark?.verdict === "blocked")) {
        setAnswer({ to: saved, inputs, ruleMark: row?.ruleMark === undefined ? { verdict: "unknown", reason: RECIPE_UNCHECKED } : row.ruleMark });
      }
    },
    judged: judgedNow, retryAsks: true,
  });
  const load = useCallback(async (signal: AbortSignal) => saved!.reread ? saved!.reread(signal)
    : (await loadAcceptedRecipeSelections(saved!.date, saved!.date)).find((r) => r.id === saved!.id), [saved]);
  const moved = saved !== null && now !== "" && now !== saved.inputs;
  useEffect(() => { if (moved) void reader.read(load); }, [moved, load, reader]);
  if (!saved) return null;
  const { ruleMark, inputs } = answer?.to === saved ? answer : saved;
  return localAvoidMark(lines) ?? verdictNow(ruleMark, inputs, now) ?? null;
}
