/** Convert parsed spoken/written amounts to grams using exact mass factors or food portion rows (null when vague). */
const GRAMS_PER_POUND = 453.59237;
export const MAX_CAPTURE_GRAMS = 5000;
const MASS_GRAMS: Record<string, number> = { g: 1, kg: 1000, mg: 0.001, oz: GRAMS_PER_POUND / 16, lb: GRAMS_PER_POUND };
const VULGAR_FRACTIONS: Record<string, string> = {
  "¼": "1/4", "½": "1/2", "¾": "3/4", "⅓": "1/3", "⅔": "2/3", "⅛": "1/8", "⅜": "3/8", "⅝": "5/8", "⅞": "7/8",
  "⅐": "1/7", "⅑": "1/9", "⅒": "1/10", "⅕": "1/5", "⅖": "2/5", "⅗": "3/5", "⅘": "4/5", "⅙": "1/6", "⅚": "5/6",
};
const WORD_NUMBERS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, half: 0.5, quarter: 0.25,
};
const UNIT_WORDS: Record<string, string> = {
  g: "g", gram: "g", grams: "g", gs: "g", kg: "kg", kilogram: "kg", kilograms: "kg", mg: "mg", milligram: "mg", milligrams: "mg",
  oz: "oz", ounce: "oz", ounces: "oz", lb: "lb", lbs: "lb", pound: "lb", pounds: "lb",
  ml: "ml", milliliter: "ml", milliliters: "ml", millilitre: "ml", millilitres: "ml",
  l: "l", liter: "l", liters: "l", litre: "l", litres: "l", fl: "fl oz", floz: "fl oz",
  cup: "cup", cups: "cup", tbsp: "tbsp", tablespoon: "tbsp", tablespoons: "tbsp", tsp: "tsp", teaspoon: "tsp", teaspoons: "tsp",
  slice: "slice", slices: "slice", piece: "piece", pieces: "piece", whole: "whole",
};
const VAGUE = new Set(["handful", "handfuls", "bunch", "some", "few", "bit", "scoop", "scoops", "serving", "servings", "portion", "portions", "plate", "bowl"]);

const normalizedUnit = (unit: string) => { const r = unit.trim().toLowerCase(); return Object.hasOwn(UNIT_WORDS, r) ? UNIT_WORDS[r] : r; };
const normalizedNotation = (text: string) => (text ?? "").replace(/⁄/g, "/")
  .replace(/([¼½¾⅐-⅞])/g, (f) => ` ${VULGAR_FRACTIONS[f]} `)
  .replace(/\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b/g, (n) => n.replaceAll(",", ""));

const QTY_TOKEN = `(?:\\d+(?:[./]\\d+)?|\\.\\d+|${Object.keys(WORD_NUMBERS).join("|")})`;
const RANGE = new RegExp(`${QTY_TOKEN}(?:\\s+(?:${Object.keys(UNIT_WORDS).join("|")}))?\\s*(?:[-–—]|\\bto\\b|\\bor\\b|\\band\\b)\\s*${QTY_TOKEN}(?![\\p{L}\\p{N}])`, "iu");
const NEGATIVE = new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:[-−–—]\\s*|(?:negative|minus)\\s+)${QTY_TOKEN}(?![\\p{L}\\p{N}])`, "iu");
const positiveOr1 = (n: number) => (Number.isFinite(n) && n > 0 ? n : 1);
const boundedGrams = (v: number) => (Number.isFinite(v) && v >= 0 && v <= MAX_CAPTURE_GRAMS ? v : null);

function readQty(token: string): number | null {
  if (Object.hasOwn(WORD_NUMBERS, token)) return WORD_NUMBERS[token];
  const frac = token.match(/^(\d+)\/(\d+)$/);
  const value = frac ? Number(frac[1]) / Number(frac[2]) : Number(token);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function parseAmount(text: string): { qty: number; unit: string } | null {
  const expanded = normalizedNotation(text);
  if (NEGATIVE.test(expanded) || RANGE.test(expanded) || /[\p{No}\p{Nl}]|\d,\d/u.test(expanded)) return null;
  const tokens = expanded.toLowerCase().replace(/[^a-z0-9/.\s]/g, " ").split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i += 1) {
    let qty = readQty(tokens[i]);
    if (qty === null) { if (/^(?:\d|\.\d)/.test(tokens[i])) return null; continue; }
    if ((tokens[i] === "a" || tokens[i] === "an") && (tokens[i + 1] === "half" || tokens[i + 1] === "quarter")) continue;
    let unitStart = i + 1;
    if (/^\d+$/.test(tokens[i]) && /^\d+\/\d+$/.test(tokens[i + 1] ?? "")) {
      const frac = readQty(tokens[i + 1]);
      if (frac === null) return null;
      qty += frac;
      unitStart += 1;
    }
    while (["of", "a", "an"].includes(tokens[unitStart])) unitStart += 1;
    const next = tokens[unitStart];
    if (VAGUE.has(next)) return null;
    return { qty, unit: Object.hasOwn(UNIT_WORDS, next) ? UNIT_WORDS[next] : "whole" };
  }
  return null;
}

export type CapturePortion = { id: number | null; description: string; gramWeight: number };

export function portionAmount(description: string): number {
  const text = normalizedNotation(description).trim();
  const mixed = text.match(/^(\d+)\s+(\d+)\/(\d+)(?![\d./])/);
  if (mixed) return positiveOr1(Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]));
  const frac = text.match(/^(\d+)\/(\d+)(?![\d./])/);
  if (frac) return positiveOr1(Number(frac[1]) / Number(frac[2]));
  const dec = text.match(/^(\d+(?:\.\d+)?|\.\d+)(?![\d/])/);
  return dec ? positiveOr1(Number(dec[1])) : 1;
}

const usable = (p: CapturePortion) =>
  Number.isFinite(p.gramWeight) && p.gramWeight > 0 && !/[\p{No}\p{Nl}]|\d,\d/u.test(normalizedNotation(p.description));

const SIZE_WORDS = new Set(["extra", "small", "medium", "large", "jumbo", "mini", "thin", "thick", "regular", "very", "or"]);
/** The unit a row's weight is for: its first word after the amount and any size. "1 cup, whole" weighs a cup, not one whole. */
function portionMeasure(description: string): string | null {
  const head = normalizedNotation(description).toLowerCase().replace(/^[\d\s./]+/, "").split(/[,(]/)[0];
  const word = head.split(/[^a-z]+/).find((w) => w !== "" && !SIZE_WORDS.has(w));
  return word === undefined ? null : normalizedUnit(word);
}

/** No row stated in `unit` is null, so the caller keeps the model's own grams. */
export function matchPortion(unit: string, portions: CapturePortion[]): CapturePortion | null {
  const want = unit.toLowerCase();
  for (const word of [want, `${want}s`]) {
    const named = portions.filter((p) => usable(p) && portionMeasure(p.description) === word);
    const pick = named.find((p) => portionAmount(p.description) === 1) ?? named[0];
    if (pick) return pick;
  }
  return null;
}

export const massGramsPerUnit = (unit: string): number | null => {
  const factor = MASS_GRAMS[normalizedUnit(unit)];
  return typeof factor === "number" ? factor : null;
};

export function gramsFor(qty: number, unit: string, portions: CapturePortion[]): number | null {
  if (!Number.isFinite(qty) || qty < 0) return null;
  const want = normalizedUnit(unit);
  const factor = massGramsPerUnit(want);
  if (factor !== null) return boundedGrams(qty * factor);
  const portion = matchPortion(want, portions);
  return portion ? boundedGrams((qty * portion.gramWeight) / portionAmount(portion.description)) : null;
}
