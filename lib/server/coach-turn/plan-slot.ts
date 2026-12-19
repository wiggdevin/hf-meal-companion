/** Pins meal suggestion and compose tool calls to the active Plan-sheet or meal-card slot. */
import { scopeSlot } from "@/lib/coach/scope";
import type { ComposeArgs, Executor, SuggestInput } from "@/lib/coach/executors";
import type { ToolName } from "@/lib/coach/registry";
import { MEAL_SLOT_IDS, type CoachTurnRequest, type MealSlotId } from "@/lib/coach/types";

const mealSlot = (v: string | undefined): MealSlotId | null => MEAL_SLOT_IDS.find((id) => id === v) ?? null;

export function planSlotOf(req: Pick<CoachTurnRequest, "surface" | "planningSlot" | "planSlot" | "text" | "scope">): MealSlotId | null {
  const scoped = scopeSlot(req.scope);
  if (scoped) return mealSlot(scoped);
  return req.surface !== "plan" ? null : req.planningSlot ?? req.planSlot ?? mealSlot(/\((meal-[1-6])\)/.exec(req.text)?.[1]);
}

export function pinPlanSlot(executors: Record<ToolName, Executor>, slot: MealSlotId | null): Record<ToolName, Executor> {
  if (!slot) return executors;
  return {
    ...executors,
    suggest_options: (userId, args) => {
      const input = args as SuggestInput;
      return executors.suggest_options(userId, input.kind === "recipe" ? args : { ...input, kind: "meal", fitRemaining: true, slot } satisfies SuggestInput);
    },
    compose_meal: (userId, args) => executors.compose_meal(userId, { ...(args as ComposeArgs), slot }),
  };
}
