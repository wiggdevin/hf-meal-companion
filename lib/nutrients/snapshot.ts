// Exact-decimal client mirror of SQL compute_item_snapshot / compute_unit_snapshot (round half away from zero to 4 dp).
import { isNutrientCode, NUTRIENT_UNITS, type NutrientCode } from "./codes";

export type NutrientValue = {
  amount: number | null; unit: string; basis: "per_100g" | "per_unit";
  per_unit?: number; source: string; source_version: string; revision_id: number | null;
};
export type Snapshot = Record<NutrientCode, NutrientValue>;
export type SnapshotMeta = { source: string; source_version: string; revision_id: number | null; units?: Partial<Record<NutrientCode, string>> };

function toDecimal(value: number): { digits: bigint; scale: number } {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`expected a finite number >= 0, got ${value}`);
  const [mantissa, expPart] = value.toString().toLowerCase().split("e");
  const [intPart, fracPart = ""] = mantissa.split(".");
  let digits = BigInt(`${intPart}${fracPart}`);
  let scale = fracPart.length - (expPart ? Number(expPart) : 0);
  if (scale < 0) { digits *= BigInt(10) ** BigInt(-scale); scale = 0; }
  return { digits, scale };
}

function roundScaled4(digits: bigint, scale: number): number {
  if (scale <= 4) return Number(digits * BigInt(10) ** BigInt(4 - scale)) / 1e4;
  const divisor = BigInt(10) ** BigInt(scale - 4);
  const quotient = digits / divisor;
  return Number((digits % divisor) * BigInt(2) >= divisor ? quotient + BigInt(1) : quotient) / 1e4;
}

export const round4 = (value: number): number => { const d = toDecimal(value); return roundScaled4(d.digits, d.scale); };

export function computeSnapshot(per100g: Record<NutrientCode, number | null>, grams: number, meta: SnapshotMeta): Snapshot {
  if (!Number.isFinite(grams) || grams < 0) throw new RangeError(`grams must be a finite number >= 0, got ${grams}`);
  const g = toDecimal(grams);
  const out: Partial<Record<NutrientCode, NutrientValue>> = {};
  for (const [key, per100] of Object.entries(per100g)) {
    if (!isNutrientCode(key) || per100 === undefined) continue;
    const amount = per100 === null ? null : (() => { const a = toDecimal(per100); return roundScaled4(a.digits * g.digits, a.scale + g.scale + 2); })();
    out[key] = { amount, unit: meta.units?.[key] ?? NUTRIENT_UNITS[key], basis: "per_100g", source: meta.source, source_version: meta.source_version, revision_id: meta.revision_id };
  }
  return out as Snapshot;
}

export function computeUnitSnapshot(perUnit: Partial<Record<string, number>>, qty: number, meta: SnapshotMeta): Snapshot {
  if (!Number.isFinite(qty) || qty <= 0) return {} as Snapshot;
  const q = toDecimal(qty);
  const out: Partial<Record<NutrientCode, NutrientValue>> = {};
  for (const [key, amount] of Object.entries(perUnit)) {
    if (!isNutrientCode(key) || typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) continue;
    const a = toDecimal(amount);
    out[key] = { amount: roundScaled4(a.digits * q.digits, a.scale + q.scale), per_unit: amount, unit: meta.units?.[key] ?? NUTRIENT_UNITS[key], basis: "per_unit", source: meta.source, source_version: meta.source_version, revision_id: meta.revision_id };
  }
  return out as Snapshot;
}

export const snapshotValue = (snapshot: Snapshot, code: NutrientCode): NutrientValue | undefined =>
  (snapshot as Partial<Record<NutrientCode, NutrientValue>>)[code];

/** Compares amount and unit only (excludes provenance); `- 1e-9` slack avoids boundary float drift. */
export function snapshotsEqual(a: Snapshot, b: Snapshot, epsilon = 1e-4): boolean {
  const [keysA, keysB] = [Object.keys(a).sort(), Object.keys(b).sort()];
  if (keysA.length !== keysB.length || keysA.some((k, i) => k !== keysB[i])) return false;
  return keysA.every((key) => {
    if (!isNutrientCode(key)) return false;
    const [left, right] = [snapshotValue(a, key), snapshotValue(b, key)];
    if (!left || !right || left.unit !== right.unit) return false;
    if (left.amount === null || right.amount === null) return left.amount === right.amount;
    return Math.abs(left.amount - right.amount) <= epsilon - 1e-9;
  });
}
