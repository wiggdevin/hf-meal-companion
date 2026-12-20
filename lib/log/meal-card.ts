/** Pure meal-card builder shared by Today and the commit request path. */
import { entryMass } from "@/lib/log/mass";
import type { LoggedFood, LoggedItem, Macros } from "@/lib/types";

export function sumMacros(items: LoggedFood[]): Macros {
  const t = items.reduce(
    (a, i) => ({ protein: a.protein + i.macros.protein, carbs: a.carbs + i.macros.carbs, fat: a.fat + i.macros.fat, kcal: a.kcal + i.macros.kcal }),
    { protein: 0, carbs: 0, fat: 0, kcal: 0 },
  );
  return { protein: Math.round(t.protein * 10) / 10, carbs: Math.round(t.carbs * 10) / 10, fat: Math.round(t.fat * 10) / 10, kcal: Math.round(t.kcal) };
}

export const mealEntryItems = (
  items: LoggedFood[],
  catalogItems: { entryId: string; itemId: string; unit: string }[],
): LoggedItem[] => items.map((it, i) => ({
  id: catalogItems.find((c) => c.entryId === it.id)?.itemId ?? it.id,
  seq: i + 1, food_ref_id: it.items?.[0]?.food_ref_id ?? `local:${it.foodId}`,
  grams: it.massUnknown ? (it.items?.[0]?.grams ?? null) : it.grams,
  qty: it.qty, unit: it.items?.[0]?.unit ?? "portion", snapshot: it.items?.[0]?.snapshot ?? {},
  foodId: it.foodId, name: it.name, portionLabel: it.portionLabel, macros: it.macros,
}));

export function mealCard(input: {
  entryId: string; at: Date; items: LoggedFood[];
  catalogItems: { entryId: string; itemId: string; unit: string }[];
  name: string; note: string;
}): LoggedFood {
  const flags = [...new Set(input.items.flatMap((i) => i.flags ?? []))];
  const count = `${input.items.length} item${input.items.length === 1 ? "" : "s"}`;
  const lines = mealEntryItems(input.items, input.catalogItems);
  const mass = entryMass(lines);
  return {
    id: input.entryId, foodId: "meal", name: input.name.trim() || `Meal · ${count}`,
    portionLabel: count, qty: 1, grams: Math.round(mass.grams),
    ...(mass.massUnknown ? { massUnknown: true as const } : {}),
    macros: sumMacros(input.items), flags: flags.length ? flags : undefined,
    note: input.note.trim() || undefined, items: lines, at: input.at.toISOString(),
  };
}
