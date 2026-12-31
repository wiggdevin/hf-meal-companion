/** What the app keeps of a grocery receipt, and what its prices say next to the published US averages. Pure. */
import { STATES } from "@/lib/shopping/average/states";
import { averageFor, boughtAmount, isFood, type AveragePrices } from "@/lib/shopping/average/estimate";
import type { AverageFood } from "@/lib/shopping/average/foods";
import { chainOf } from "@/lib/shopping/chains";
import { asKind, type Amount } from "@/lib/shopping/kroger/amounts";
import { mayAsk } from "@/lib/shopping/kroger/ask";
import { weightsOf } from "@/lib/shopping/kroger/measures";
import type { PriceUnit, QuoteBasis } from "@/lib/shopping/pricing";
import { inFoodWords } from "@/lib/shopping/receipt/words";

export const MAX_LINES = 60;
export type Size = { size: number; unit: PriceUnit };
/** `count` packs or pieces of `size` each cost `paid` together. */
export type ReceiptLine = { name: string; paid: number; count: number; size: number; unit: PriceUnit; weighed: boolean };
export type DraftLine = Omit<ReceiptLine, "size" | "unit"> & {
  /** Null when the receipt does not print it: the person says it, or the line is not saved. */
  size: number | null; unit: PriceUnit | null;
  /** The pack that shops commonly sell, to offer for a missing size. Never used by itself. */
  common: Size | null;
};
export type ReceiptDraft = { store: string | null; chain: string | null; state: string | null; date: string | null; lines: DraftLine[];
  /** The receipt has as many lines as one photo can give. There can be more on it. */
  full: boolean };
/** What the phone sends after the person checked the lines. */
export type ReceiptToSave = { receiptId: string; store: string; state: string | null; date: string; today: string; share?: boolean; lines: ReceiptLine[] };
/** `level`: how far the prices are from the US average, or null when too few of the foods have one. */
export type ReceiptSaved = { receiptId: string; saved: number; removed: boolean; shared: boolean; level: { percent: number; foods: number } | null };
/** One receipt that the account has. */
export type ReceiptKept = { receiptId: string; store: string; date: string; foods: number; shared: boolean };
/** What the page may offer: nothing, prices for the person alone, or also a way to share them. */
export type ReceiptsMode = "off" | "own" | "shared";
export type RawReceipt = {
  store: string | null; state: string | null; date: string | null;
  lines: readonly { name: string; paid: number; count: number; size: number | null; unit: PriceUnit | null; weighed: boolean }[];
};

const LIMIT = { paid: 500, count: 99, size: 100_000, name: 80, store: 60 } as const;
/** A long number on a receipt is a card, a loyalty account or a telephone. */
const tidy = (text: string, max: number) => [...text.normalize("NFC").replace(/[\p{Cc}\p{Cf}\p{Cs}*#]+/gu, " ").replace(/\d(?:[\s.-]?\d){4,}/g, " ").replace(/\s+/g, " ").trim()].slice(0, max).join("").trim();
const cents = (usd: number) => Math.round(usd * 100) / 100;
const inside = (n: number | null, max: number): n is number => n !== null && Number.isFinite(n) && n > 0 && n <= max;

/** From the pharmacy shelf. "Vitamin D milk" is milk. */
const REMEDY = /\b(?:melatonin|supplements?|multi-?vitamins?|vitamins?(?!\s+(?:[a-d]\s+)?(?:milk|water)\b)|cough|lozenges?|probiotics?(?!\s+(?:yogurt|drink)\b)|laxatives?|antacids?|castor oil)\b/i;
/** The name of a food in the words of `words.ts`, or null for all else: a household item, a medicine, alcohol, and words that tell something about a person. */
export function foodName(raw: string): string | null {
  const name = tidy(raw, LIMIT.name);
  return isFood(name) && !REMEDY.test(name) && mayAsk({ name, note: null }) ? inFoodWords(name) : null;
}
/** The chain when it is a known one. For another shop the name as it stands, up to the number of its street. */
export function storeName(raw: string | null): string | null {
  const name = tidy(raw ?? "", LIMIT.store);
  return chainOf(name) ?? (name.replace(/(?<=\p{L}.*)[\s,]+\d{2,}[a-z]?\s+\p{L}.*$/iu, "").trim() || null);
}
export const stateCode = (raw: string | null): string | null => STATES.find(([, code]) => code === (raw ?? "").trim().toUpperCase())?.[1] ?? null;
/** The day of the receipt. Null for a day that does not exist, one to come, and one so long ago that the prices say nothing. */
export function receiptDay(raw: string | null, today: string): string | null {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(raw ?? "") ? Date.parse(`${raw}T00:00:00Z`) : NaN, days = (Date.parse(`${today}T00:00:00Z`) - at) / 86_400_000;
  return days >= 0 && days <= 365 && new Date(at).toISOString().slice(0, 10) === raw ? raw : null;
}

const OZ = 28.3495, FL_OZ = 29.5735;
const IN: Readonly<Record<PriceUnit, readonly ["g" | "ml" | "ct", number]>> = {
  g: ["g", 1], kg: ["g", 1000], oz: ["g", OZ], lb: ["g", 453.592], ml: ["ml", 1], l: ["ml", 1000], fl_oz: ["ml", FL_OZ], each: ["ct", 1],
};
function commonSize(food: AverageFood | null): Size | null {
  const pack = food && (food.pack ?? (food.kind === "ct" ? food.per : null));
  if (!food || !pack) return null;
  return food.kind === "ct" ? { size: pack, unit: "each" } : food.kind === "g" ? { size: Math.round(pack / OZ), unit: "oz" } : { size: Math.round(pack / FL_OZ), unit: "fl_oz" };
}
export function draftOf(raw: RawReceipt, prices: AveragePrices, today: string): ReceiptDraft {
  const store = storeName(raw.store);
  const lines = raw.lines.flatMap((line): DraftLine[] => {
    const name = foodName(line.name), paid = cents(line.paid);
    if (!name || !inside(paid, LIMIT.paid)) return [];
    const pack = inside(line.size, LIMIT.size) && line.unit ? { size: line.size, unit: line.unit } : null, weighed = line.weighed && pack !== null && IN[pack.unit][0] === "g";
    return [{ name, paid, count: !weighed && Number.isInteger(line.count) && inside(line.count, LIMIT.count) ? line.count : 1,
      size: pack?.size ?? null, unit: pack?.unit ?? null, weighed, common: pack ? null : commonSize(averageFor(name, prices.usd)) }];
  }).slice(0, MAX_LINES);
  return { store, chain: chainOf(store), state: stateCode(raw.state), date: receiptDay(raw.date, today), lines, full: raw.lines.length >= MAX_LINES };
}

/** What was paid next to what the published average asks for the same amount: 0.88 is 12% less. */
export type Against = { key: string; ratio: number };
/** Further off than this it is a misread price or size, or another food. */
const FAR = 4;
/** "Black beans 15.5 oz" is a can, and "Diced tomatoes 28 oz" is a large one. Dry beans come by the pound, and a bag from the freezer says so. */
function isCan({ name, size, unit, weighed }: ReceiptLine): boolean {
  const [kind, one] = IN[unit], g = Math.round(size * one);
  return !weighed && kind === "g" && ((g >= 396 && g < 453) || (g >= 793 && g <= 823)) && !/\b(?:frozen|fresh|dry|dried)\b/i.test(name);
}
export function againstAverage(line: ReceiptLine, prices: AveragePrices): Against | null {
  const canned = isCan(line) ? averageFor(`${line.name}, canned`, prices.usd) : null, food = canned?.key.startsWith("ers:Canned:") ? canned : averageFor(line.name, prices.usd);
  if (!food) return null;
  const [kind, one] = IN[line.unit], said: Amount = { kind, n: line.size * line.count * one }, w = weightsOf(line.name, false, food.table ?? food.labels[0]);
  // Two avocados weigh what two of them weigh in the shop, with the peel. "One milk" says nothing about how much it is.
  const pieces = kind === "ct" && food.kind !== "ct", loose = pieces && food.pack === null ? boughtAmount(food, said, w, prices.eaten, true) : null;
  const n = pieces ? (loose?.known ? loose.n : null) : asKind(said, food.kind, w)?.n ?? null;
  const ratio = n ? line.paid / ((n / food.per) * prices.usd[food.key]) : 0;
  return ratio >= 1 / FAR && ratio <= FAR ? { key: food.key, ratio: Math.round(ratio * 1000) / 1000 } : null;
}
/** Fewer foods than this say something about a food, and not about a store. */
export const LEVEL_FOODS = 3;
/** How far the receipt is from the average, in percent: -12 is 12% less. Each food counts once, whatever it costs. */
export function receiptLevel(found: readonly Against[]): { percent: number; foods: number } | null {
  const mean = (logs: readonly number[]) => logs.reduce((a, b) => a + b, 0) / logs.length;
  const foods = [...new Set(found.map((f) => f.key))].map((key) => mean(found.filter((f) => f.key === key).map((f) => Math.log(f.ratio))));
  return foods.length < LEVEL_FOODS ? null : { percent: Math.round((Math.exp(mean(foods)) - 1) * 100), foods: foods.length };
}

/** The line as the price book keeps it: the price of one piece, one pack, or one pound. */
export function quoteOf(line: ReceiptLine): { basis: QuoteBasis; amount: number; quantity: number; unit: PriceUnit } {
  // Worked out of a sum, so it can have more decimals than a price tag.
  const part = (n: number) => Math.round((line.paid / n) * 1_000_000) / 1_000_000;
  if (line.unit === "each") return { basis: "each", amount: part(line.size * line.count), quantity: 1, unit: "each" };
  return line.weighed ? { basis: "per_weight", amount: part(line.size), quantity: 1, unit: line.unit } : { basis: "package", amount: part(line.count), quantity: line.size, unit: line.unit };
}
