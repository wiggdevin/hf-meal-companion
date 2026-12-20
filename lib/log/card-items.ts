/** Reconcile a card's items against the server row by item id, preserving unsent `local:` lines. */
import { amountLabel, massOf, relabelLostMass } from "@/lib/log/mass";
import type { LoggedFood } from "@/lib/types";
import { LABEL_FOOD_PLACEHOLDER_REF } from "@/lib/capture/label-food";

type Item = NonNullable<LoggedFood["items"]>[number];

export function mergedItems(entry: LoggedFood, rows: Record<string, unknown>[]): Item[] {
  const fromRow = new Map(rows.map((row, i) => {
    const item = itemFor(row, i, entry);
    return [item.id, item] as const;
  }));
  const held = (entry.items ?? []).flatMap((item) => {
    const answered = fromRow.get(item.id);
    if (answered) { fromRow.delete(item.id); return [answered]; }
    return item.food_ref_id.startsWith("local:") ? [item] : [];
  });
  return [...held, ...fromRow.values()];
}

function itemFor(row: Record<string, unknown>, index: number, entry: LoggedFood): Item {
  const held = entry.items?.find((item) => item.id === row.id);
  const grams = massOf("grams" in row ? row.grams : held?.grams);
  const snapshot = (row.snapshot ?? held?.snapshot ?? {}) as Item["snapshot"];
  const food_ref_id = typeof row.food_ref_id === "string" ? row.food_ref_id : held?.food_ref_id ?? "";
  const seq = typeof row.seq === "number" ? row.seq : index + 1;
  const qty = typeof row.qty === "number" ? row.qty : held?.qty ?? grams ?? 1;
  const unit = typeof row.unit === "string" ? row.unit : held?.unit ?? "g";
  if (held && (held.food_ref_id === food_ref_id || held.food_ref_id === LABEL_FOOD_PLACEHOLDER_REF)) {
    return relabelLostMass(held, { ...held, seq, food_ref_id, grams, qty, unit, snapshot });
  }
  return {
    id: String(row.id ?? `${entry.id}:${index}`), seq, food_ref_id, grams, qty, unit, snapshot,
    foodId: "catalog:0", name: "Added on another device", portionLabel: amountLabel({ grams, qty, unit }),
    macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 },
  };
}
