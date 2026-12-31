/** The lines of a receipt while the person checks them. Pure. */
import type { PriceUnit } from "@/lib/shopping/pricing";
import type { DraftLine, ReceiptLine, Size } from "@/lib/shopping/receipt/read";

/** What stands in the boxes. A line without a size is not saved. */
export type CheckRow = { id: number; name: string; paid: string; count: string; size: string; unit: PriceUnit | null; weighed: boolean; common: Size | null };
export const UNITS: readonly { value: PriceUnit; label: string }[] = [
  { value: "oz", label: "oz" }, { value: "lb", label: "lb" }, { value: "fl_oz", label: "fl oz" }, { value: "each", label: "pieces" },
  { value: "g", label: "g" }, { value: "kg", label: "kg" }, { value: "ml", label: "ml" }, { value: "l", label: "L" },
];
const WEIGHTS: ReadonlySet<string> = new Set<PriceUnit>(["oz", "lb", "g", "kg"]);
export const checkRows = (lines: readonly DraftLine[]): CheckRow[] => lines.map((l, id) => ({
  id, name: l.name, paid: l.paid.toFixed(2), count: String(l.count), size: l.size === null ? "" : String(l.size), unit: l.unit, weighed: l.weighed, common: l.common }));

/** What a line still needs before it can be saved. */
export type Gap = "size" | "paid" | "count";
/** "$3,49" is 3.49 and "1,200" is 1200. Null for all that is no amount. */
function amount(typed: string, max: number): number | null {
  const text = typed.replace(/[$\s]/g, "").replace(/,(\d{1,2})$/, ".$1").replace(/,/g, ""), n = /^\d*\.?\d+$|^\d+\.$/.test(text) ? Number(text) : 0;
  return n > 0 && n <= max ? n : null;
}
/** Sold by weight at the till: one amount, and no packs. It ends when the person says pieces or a volume. */
export const isWeighed = (row: CheckRow): boolean => row.weighed && row.unit !== null && WEIGHTS.has(row.unit);
function readRow(row: CheckRow): { line: ReceiptLine } | { gap: Gap } {
  const paid = Math.round((amount(row.paid, 500) ?? 0) * 100) / 100, size = amount(row.size, 100_000), weighed = isWeighed(row), count = weighed ? 1 : amount(row.count, 99);
  if (!size || !row.unit) return { gap: "size" };
  if (!paid) return { gap: "paid" };
  return count && Number.isInteger(count) ? { line: { name: row.name, paid, count, size, unit: row.unit, weighed } } : { gap: "count" };
}
/** The line to save, or null while something is missing. */
export const lineOf = (row: CheckRow): ReceiptLine | null => { const read = readRow(row); return "line" in read ? read.line : null; };
export const gapOf = (row: CheckRow): Gap | null => { const read = readRow(row); return "gap" in read ? read.gap : null; };
export const sizeText = ({ size, unit }: Size): string => {
  const n = Number(size.toFixed(2));
  return unit === "each" ? `${n} ${n === 1 ? "piece" : "pieces"}` : `${n} ${UNITS.find((u) => u.value === unit)?.label}`;
};
/** "2 × 16 oz", and "6 pieces" for two packs of three. */
export const amountText = (l: ReceiptLine): string =>
  l.count === 1 ? sizeText(l) : l.unit === "each" ? sizeText({ size: l.size * l.count, unit: "each" }) : `${l.count} × ${sizeText(l)}`;
