/** Shared unknown-mass helpers so `grams: null` never turns into 0 or NaN. */
import type { LoggedFood, LoggedItem } from "@/lib/types";

/** How an amount is written: "2 × slice". */
export type PortionWords = { qty: number; unit: string; portionId: number | null; wasEdited: boolean; label: string };

const fmt = (n: number) => String(Math.round(n * 10) / 10);

export function massOf(grams: unknown): number | null {
  if (grams === null || grams === undefined || grams === "") return null;
  const n = typeof grams === "number" ? grams : Number(grams);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function entryMass(items: readonly { grams: number | null | undefined }[]): { grams: number; massUnknown: boolean } {
  let grams = 0;
  let massUnknown = false;
  for (const item of items) {
    const mass = massOf(item.grams);
    if (mass === null) massUnknown = true;
    else grams += mass;
  }
  return { grams, massUnknown };
}

export function amountLabel(item: { grams: number | null | undefined; qty: number; unit: string }): string {
  const mass = massOf(item.grams);
  if (mass !== null) return `${fmt(mass)} g`;
  return item.unit === "g" ? "mass unknown" : `${fmt(item.qty)} ${item.unit}`;
}

export const relabelLostMass = <T extends LoggedItem>(previous: { grams: number | null } | undefined, next: T): T =>
  next.grams === null && massOf(previous?.grams) !== null ? { ...next, portionLabel: amountLabel(next) } : next;

export function cardMassPatch(entry: LoggedFood, items: readonly LoggedItem[]): Partial<LoggedFood> {
  const { grams, massUnknown } = entryMass(items);
  if (!massUnknown && entry.massUnknown !== true) return {};
  const single = entry.foodId !== "meal" && items.length === 1;
  const relabel = single && massUnknown !== (entry.massUnknown === true);
  return {
    grams: single ? grams : Math.round(grams),
    massUnknown: massUnknown ? true : undefined,
    ...(relabel ? { portionLabel: amountLabel(items[0]) } : {}),
  };
}

export const withItemMass = (entry: LoggedFood, items: LoggedItem[]): Partial<LoggedFood> =>
  ({ items, ...cardMassPatch(entry, items) });

export const withServerAmount = (
  item: LoggedItem,
  server: { grams: number | null; qty: number; unit: string; snapshot: LoggedItem["snapshot"] },
): LoggedItem =>
  relabelLostMass(item, { ...item, ...(server.grams === null ? { qty: server.qty, unit: server.unit } : {}), grams: server.grams, snapshot: server.snapshot });
