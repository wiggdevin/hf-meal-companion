/** Convert portion or mass units to grams (pure; returns null for units needing a portion row). */
export const LOG_UNITS = ["g", "oz", "portion", "each"] as const;
export type LogUnit = (typeof LOG_UNITS)[number];

const GRAMS_PER_OZ = 28.349523125;
const UNIT_SET: ReadonlySet<string> = new Set(LOG_UNITS);

export const isLogUnit = (value: string): value is LogUnit => UNIT_SET.has(value);
export const roundGrams = (value: number): number => {
  const rounded = Math.round(value * 10) / 10;
  return rounded === 0 && value > 0 ? 0.1 : rounded;
};

function assertQty(qty: number): void {
  if (!Number.isFinite(qty) || qty < 0) throw new RangeError(`qty must be a finite number >= 0, got ${qty}`);
}

export function gramsForPortion(portion: { gramWeight: number }, qty: number): number {
  assertQty(qty);
  if (!Number.isFinite(portion.gramWeight) || portion.gramWeight <= 0) {
    throw new RangeError(`gramWeight must be a finite number > 0, got ${portion.gramWeight}`);
  }
  return roundGrams(portion.gramWeight * qty);
}

export function gramsFromUnit(qty: number, unit: LogUnit): number | null {
  assertQty(qty);
  return unit === "g" ? roundGrams(qty) : unit === "oz" ? roundGrams(qty * GRAMS_PER_OZ) : null;
}

export function parseGramsText(text: string): number | null {
  const plain = (text ?? "").trim().replace(",", ".");
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(plain)) return null;
  const n = Number(plain);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
