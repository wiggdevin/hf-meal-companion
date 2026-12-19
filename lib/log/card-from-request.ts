import { deriveMealTitle } from "@/lib/coach/meal-title";
import type { LogCommitRequest } from "@/lib/log/contract";
import { amountLabel, entryMass } from "@/lib/log/mass";
import type { LoggedFood } from "@/lib/types";

/** Fallback card rebuilt from a commit request when no saved card remains. */
export function cardFromRequest(req: LogCommitRequest, previous?: LoggedFood): LoggedFood {
  const prevName = previous?.name.trim();
  const count = `${req.items.length} item${req.items.length === 1 ? "" : "s"}`;
  const title = req.title?.trim()
    || (prevName && prevName !== "Logged meal" ? prevName : deriveMealTitle(previous?.items ?? []))
    || (previous ? "Logged meal" : `Meal · ${count}`);
  if (previous) {
    return { ...previous, id: req.entry_id, name: title, slot: req.slot, at: req.eaten_at, ...(req.note?.trim() ? { note: req.note } : {}) };
  }
  const { grams, massUnknown } = entryMass(req.items);
  return {
    id: req.entry_id, foodId: "meal", name: title, slot: req.slot, portionLabel: count, qty: 1, grams,
    ...(massUnknown ? { massUnknown: true as const } : {}),
    macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, ...(req.note ? { note: req.note } : {}),
    items: req.items.map((item, i) => ({
      id: item.id, seq: item.seq ?? i + 1, food_ref_id: item.food_ref_id, grams: item.grams,
      qty: item.qty, unit: item.unit, snapshot: {}, foodId: "catalog:0", name: "Logged food",
      portionLabel: amountLabel(item), macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
    })),
    at: req.eaten_at,
  };
}
