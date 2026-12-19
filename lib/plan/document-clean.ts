/** Screens uploaded document text and parses meal times/amounts. Pure. */
import type { DocumentReadOutput } from "@/lib/ai/document";
import { clockLabel, occasionAt } from "@/lib/meals/occasion";
import type { DocumentDay, DocumentFood, DocumentMeal } from "@/lib/plan/document-types";
import { dishTitle, foodName } from "@/lib/plan/inspire-types";

export function cleanAmount(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = raw.normalize("NFKC").replace(/[^\p{L}\p{N} .,/()½¼¾⅓⅔-]/gu, " ").replace(/\s+/g, " ").trim();
  return text && text.length <= 24 && text.split(" ").length <= 4 && /\d|½|¼|¾|⅓|⅔/.test(text) ? text : null;
}

export const clockOf = (raw: string | null | undefined): string | null => {
  const s = raw?.trim().toLowerCase().replace(/^(\d{1,2})\.(\d{2})/, "$1:$2").replace(/([ap])\.m\.$/i, "$1m");
  return s && /^\d{1,2}(?::\d{2})?\s*(?:am|pm)?$/.test(s) ? clockLabel(s) : null;
};

function cleanFoods(raw: readonly { name: string; amount: string | null }[]): DocumentFood[] {
  const out: DocumentFood[] = [];
  for (const item of raw) {
    const name = foodName(item.name);
    if (!name) continue;
    const amount = cleanAmount(item.amount);
    out.push({ name, amount, ...(amount === null && item.amount?.trim() ? { amountUnreadable: true as const } : {}) });
    if (out.length === 12) break;
  }
  return out;
}

export function cleanDays(raw: DocumentReadOutput["days"]): DocumentDay[] {
  const days: DocumentDay[] = [];
  for (const [index, day] of raw.entries()) {
    const meals: DocumentMeal[] = day.meals.slice(0, 8).flatMap((meal, at) => {
      const foods = cleanFoods(meal.foods);
      return foods.length ? [{ name: dishTitle(meal.name) ?? `Meal ${at + 1}`, time: clockOf(meal.time), foods }] : [];
    });
    if (meals.length) days.push({ label: dishTitle(day.label) ?? `Day ${index + 1}`, meals });
    if (days.length === 7) break;
  }
  return days;
}

export const cleanRecipeIngredients = (raw: DocumentReadOutput["ingredients"]) => cleanFoods(raw);

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
const PERIOD_WORDS: Partial<Record<string, RegExp>> = { breakfast: /\bbreakfast\b/i, lunch: /\blunch\b/i, dinner: /\b(dinner|supper)\b/i };

export function matchMeal(days: readonly DocumentDay[], at: { slot: string; slotTime: string; localDate: string }): { day: number; meal: number } | null {
  if (!days.length) return null;
  const weekday = WEEKDAYS[new Date(`${at.localDate}T12:00:00Z`).getUTCDay()];
  const named = days.findIndex((d) => d.label.toLowerCase().includes(weekday));
  const day = named >= 0 ? named : 0;
  const meals = days[day].meals;
  const n = at.slot.match(/^meal-(\d)$/)?.[1];
  let meal = n ? meals.findIndex((m) => new RegExp(`\\bmeal\\s*${n}\\b`, "i").test(m.name)) : -1;
  if (meal < 0) {
    const slotAt = minutes(at.slotTime);
    meal = meals.map((m, i) => ({ i, gap: m.time ? Math.abs(minutes(m.time) - slotAt) : Infinity }))
      .filter((m) => m.gap <= 90).sort((a, b) => a.gap - b.gap)[0]?.i ?? -1;
  }
  const period = PERIOD_WORDS[occasionAt(at.slotTime)];
  if (meal < 0 && period) meal = meals.findIndex((m) => period.test(m.name));
  if (meal < 0 && n && Number(n) <= meals.length) meal = Number(n) - 1;
  return meal >= 0 ? { day, meal } : null;
}

export type ParsedAmount = { grams: number } | { count: number } | { measure: string; count: number };
export const FRACTIONS: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3 };
const WEIGHTS: [string, number][] = [["g|gr|gram|grams", 1], ["kg|kilo|kilos|kilogram|kilograms", 1000], ["oz|ounce|ounces", 28.35], ["lb|lbs|pound|pounds", 453.6]];
const MEASURES: [string, string][] = [
  ["cups?", "cup"], ["tbsps?|tablespoons?|tbs", "tbsp"], ["tsps?|teaspoons?", "tsp"], ["ml|millilitres?|milliliters?", "ml"],
  ["l|litres?|liters?", "l"], ["scoops?", "scoop"], ["handfuls?", "handful"], ["slices?", "slice"], ["pieces?", "piece"],
];
const whole = (words: string) => new RegExp(`^(?:${words})$`);
export const isWeightUnit = (word: string) => WEIGHTS.some(([w]) => whole(w).test(word.toLowerCase()));
export const labelHasMeasure = (label: string, measure: string) => {
  const words = MEASURES.find(([, name]) => name === measure)?.[0];
  return !!words && new RegExp(`\\b(?:${words})\\b`, "i").test(label.toLowerCase().replace(/(\d)([a-z])/g, "$1 $2"));
};

export function leadingNumber(text: string): { value: number; length: number } | null {
  const slash = text.match(/^(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)/);
  if (slash && Number(slash[3]) > 0) return { value: Number(slash[1] ?? 0) + Number(slash[2]) / Number(slash[3]), length: slash[0].length };
  const m = text.match(/^(\d{1,3}(?:,\d{3})+(?![\d,.])|\d+(?:[.,]\d+)?)?\s*([½¼¾⅓⅔])?/);
  if (!m || (!m[1] && !m[2])) return null;
  const n = m[1] ? (/^\d{1,3}(?:,\d{3})+$/.test(m[1]) ? Number(m[1].replace(/,/g, "")) : Number(m[1].replace(",", "."))) : 0;
  return { value: n + (m[2] ? FRACTIONS[m[2]] : 0), length: m[0].length };
}

export function parseAmount(amount: string | null): ParsedAmount | null {
  if (!amount) return { count: 1 };
  const text = amount.toLowerCase().replace(/(\d)([a-z])/g, "$1 $2");
  const lead = leadingNumber(text);
  if (!lead || lead.value <= 0) return null;
  const rest = text.slice(lead.length).trim();
  const can = rest.match(/^\(?\s*(\d+(?:\.\d+)?)\s*(oz|ounces?|g|grams?|lbs?|pounds?|kg)\.?\s*\)?\s*(cans?|tins?|jars?|packages?|pkgs?|bottles?)?$/);
  if (can && (rest.startsWith("(") || can[3])) {
    const per = WEIGHTS.find(([w]) => whole(w).test(can[2]));
    const grams = per ? Math.round(lead.value * Number(can[1]) * per[1]) : 0;
    return grams > 0 && grams <= 20000 ? { grams } : null;
  }
  if (rest.startsWith("(")) return null;
  const unit = rest.split(" ")[0] ?? "";
  const weight = WEIGHTS.find(([w]) => whole(w).test(unit));
  if (weight) return { grams: Math.round(lead.value * weight[1]) };
  const measure = MEASURES.find(([w]) => whole(w).test(unit));
  return measure ? { measure: measure[1], count: lead.value } : lead.value <= 12 ? { count: lead.value } : null;
}
