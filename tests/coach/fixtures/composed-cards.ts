/** Composed meals as a saved turn holds them, for the tests of a card's action id (JG-012). */
import type { ComposedMeal } from "@/lib/coach/compose";
import { toMessageView, type CoachMessageView } from "@/lib/coach/message-view";

export const FIRST = "3f1b1a2c-0000-4000-8000-0000000000a1";
export const SECOND = "3f1b1a2c-0000-4000-8000-0000000000a2";

export function composedMeal(name: string, over: Partial<ComposedMeal> = {}): ComposedMeal {
  return {
    wish: name, slot: "meal-2", flagged: [], fitsTarget: true, fitNote: null,
    target: { kcal: 400, protein: 30, carbs: 50, fat: 10 },
    totals: { kcal: 234, protein: 4.9, carbs: 50.4, fat: 0.5 },
    items: [{ name, foodRefId: `ref-${name}`, catalogFoodRevisionId: 71, grams: 180,
      kcalPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3,
      macros: { kcal: 234, protein: 4.9, carbs: 50.4, fat: 0.5 }, verdict: "allowed" }],
    ...over,
  };
}

/** The assistant message as both the live turn and a reopened thread send it (`toMessageView`). */
export function savedMessage(id: string, composed: ComposedMeal[], ideas?: ComposedMeal[]): CoachMessageView {
  return toMessageView({ id, role: "assistant", content: "Some ideas", seq: 2,
    created_at: "2026-10-12T12:00:00.000Z",
    tool_calls: { composed, ...(ideas ? { blocks: [{ kind: "food_ideas", v: 1, id: `block-${id}`, ideas }] } : {}) },
  } as never);
}
