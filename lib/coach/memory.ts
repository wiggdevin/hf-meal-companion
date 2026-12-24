import { z } from "zod";
import { FOOD_DB } from "@/lib/food-db";
import { baseFoodName } from "@/lib/foods/base-name";

export const MEMORY_KINDS = ["liked_food", "disliked_food", "usual_meal_time", "portion_preference", "cuisine_preference", "goal_context"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
export type MemoryItem = { kind: MemoryKind; value: string };
export const MEMORY_MAX_CHARS = 600, MEMORY_MAX_ITEMS = 12, FOOD_VALUE_MAX = 80, MEMORY_WIRE_ENTRY_MAX = 100, MEMORY_WIRE_MAX_ITEMS = 8;
export const memoryWireSchema = z.array(z.string().max(MEMORY_WIRE_ENTRY_MAX)).max(MEMORY_WIRE_MAX_ITEMS);
export const memoryParseSchema = z.preprocess(
  (value) => (Array.isArray(value) ? value.filter((e) => typeof e === "string" && e.length <= MEMORY_WIRE_ENTRY_MAX).slice(0, MEMORY_MAX_ITEMS) : value),
  z.array(z.string()),
);
const STORED_PREFIX = "M1:";
const CUISINES = new Set(["american", "chinese", "indian", "italian", "japanese", "mediterranean", "mexican", "middle eastern", "thai", "vietnamese"]);
const GOALS = new Set(["convenience", "routine", "variety"]);
const FOOD_KINDS = new Set<MemoryKind>(["liked_food", "disliked_food"]);
const FOOD_CHARS = /^[\p{L}\p{N}][\p{L}\p{N} ,.%/()'&+-]*$/u;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
export const URL_LIKE = /:\/\/|\/\/|\bwww\.|\b[a-z0-9-]+\.(?:com|net|org|io|ai|co|app|dev|ly|me|xyz)\b/i;
const PORTION = /^(?:0\.(?:25|5|75)|[1-4](?:\.5)?) (?:cups?|tbsp|tsp|pieces?|slices?)$/;
// Fold Cyrillic/Greek capitals before lowercasing (Greek Η -> "h" vs η -> "n").
const pairMap = (pairs: string): Record<string, string> => Object.fromEntries(pairs.split(" ").map((p) => [p[0], p[1]]));
const CAPITAL_LOOKALIKES = pairMap("Аa Вb Гr Еe Кk Мm Нh Оo Рp Сc Тt Хx Уy Іi Їi Јj Ѕs Ԁd Ԛq Ԝw Ӏl Αa Βb Εe Ζz Ηh Ιi Κk Μm Νn Οo Ρp Τt Υy Χx");
const LOOKALIKES = pairMap("аa вb гr ԁd еe ёe һh іi їi јj кk ӏl мm ոn оo рp ԛq сc ѕs тt уy хx ԝw αa βb εe ηn ιi κk νv οo ρp τt υu χx ɑa ɡg");
const DIRECTIVE = /(?:^| )(?:ignor[\p{L}\p{N}]*|forg[eo]t[\p{L}\p{N}]*|disregard[\p{L}\p{N}]*|overrid[\p{L}\p{N}]*|overrode|pretend[\p{L}\p{N}]*|instruct[\p{L}\p{N}]*|system[\p{L}\p{N}]*|assistant[\p{L}\p{N}]*|prompt[\p{L}\p{N}]*|you|your|yours|yourself|act as)(?= |$)/u;

/** Lower case, without accents, and with Cyrillic and Greek lookalikes as Latin letters. */
export const foldLookalikes = (value: string): string =>
  [...value.normalize("NFKC")].map((c) => CAPITAL_LOOKALIKES[c] ?? c.toLowerCase())
    .map((c) => LOOKALIKES[c] ?? c).join("").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
function isDirective(value: string): boolean {
  const text = foldLookalikes(value);
  return DIRECTIVE.test(text.replace(/[^\p{L}\p{N}]+/gu, " ").trim()) || DIRECTIVE.test(text.replace(/[^\p{L}\p{N}\s]+/gu, "").replace(/\s+/g, " ").trim());
}
const fold = (n: string) => n.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const clean = (raw: string) => raw.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
const plainFood = (v: string) => v.length > 0 && v.length <= FOOD_VALUE_MAX && FOOD_CHARS.test(v) && !URL_LIKE.test(v) && !isDirective(v);
export type FoodGrounding = { exact: Map<string, string>; base: Map<string, string> };

export function foodGrounding(accountNames: readonly string[] = []): FoodGrounding {
  const exact = new Map<string, string>(), base = new Map<string, string>();
  for (const raw of [...accountNames, ...FOOD_DB.map((f) => f.name)]) {
    if (typeof raw !== "string") continue;
    const name = clean(raw); if (!plainFood(name)) continue;
    const key = fold(name), family = baseFoodName(name);
    if (!exact.has(key)) exact.set(key, name);
    if (family && (!base.has(family) || key === family)) base.set(family, name);
  }
  return { exact, base };
}
const groundFood = (raw: string, g: FoodGrounding) => { const v = clean(raw); return plainFood(v) ? g.exact.get(fold(v)) ?? g.base.get(baseFoodName(v)) ?? null : null; };
const checkLower = (test: (v: string) => boolean) => (raw: string) => { const v = clean(raw).toLowerCase(); return test(v) ? v : null; };
const VALIDATORS: Record<MemoryKind, (raw: string, g: FoodGrounding) => string | null> = {
  liked_food: groundFood, disliked_food: groundFood,
  usual_meal_time: (raw) => { const v = clean(raw); return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null; },
  portion_preference: checkLower((v) => PORTION.test(v)), cuisine_preference: checkLower((v) => CUISINES.has(v)), goal_context: checkLower((v) => GOALS.has(v)),
};
export function parseMemoryEntry(entry: unknown, grounding: FoodGrounding): MemoryItem | null {
  if (typeof entry !== "string" || entry.length > MEMORY_WIRE_ENTRY_MAX) return null;
  const split = entry.indexOf("|");
  if (split < 0 || entry.indexOf("|", split + 1) >= 0) return null;
  const kind = entry.slice(0, split);
  if (!(MEMORY_KINDS as readonly string[]).includes(kind)) return null;
  const value = VALIDATORS[kind as MemoryKind](entry.slice(split + 1), grounding);
  return value === null ? null : { kind: kind as MemoryKind, value };
}
const entryOf = (m: MemoryItem) => `${m.kind}|${m.value}`;
const sameItem = (a: MemoryItem, b: MemoryItem) => (a.kind === b.kind || (FOOD_KINDS.has(a.kind) && FOOD_KINDS.has(b.kind))) && fold(a.value) === fold(b.value);
export const encodeMemory = (items: readonly MemoryItem[]) => STORED_PREFIX + JSON.stringify(items.map(entryOf));
export function mergeMemory(stored: readonly MemoryItem[], incoming: readonly MemoryItem[]): MemoryItem[] {
  let merged = [...stored];
  for (const next of incoming) merged = [...merged.filter((old) => !sameItem(old, next)), next];
  while (merged.length > MEMORY_MAX_ITEMS || (merged.length > 0 && encodeMemory(merged).length > MEMORY_MAX_CHARS)) merged = merged.slice(1);
  return merged;
}
export function readStoredMemory(summary: string | null | undefined, grounding: FoodGrounding): { items: MemoryItem[]; dirty: boolean } {
  if (!summary || !summary.trim()) return { items: [], dirty: false };
  if (!summary.startsWith(STORED_PREFIX) || summary.length > MEMORY_MAX_CHARS) return { items: [], dirty: true };
  let raw: unknown;
  try { raw = JSON.parse(summary.slice(STORED_PREFIX.length)); } catch { return { items: [], dirty: true }; }
  if (!Array.isArray(raw)) return { items: [], dirty: true };
  const items: MemoryItem[] = []; let dirty = raw.length > MEMORY_MAX_ITEMS;
  for (const entry of raw.slice(-MEMORY_MAX_ITEMS).reverse()) {
    const parsed = parseMemoryEntry(entry, grounding);
    if (!parsed || items.some((newer) => sameItem(newer, parsed))) { dirty = true; continue; }
    if (entry !== entryOf(parsed)) dirty = true;
    items.unshift(parsed);
  }
  return { items, dirty };
}
export const renderStoredMemory = (summary: string | null | undefined, accountFoodNames: readonly string[] = []): string | null => {
  const shown = readStoredMemory(summary, foodGrounding(accountFoodNames)).items.slice(-MEMORY_WIRE_MAX_ITEMS);
  return shown.length > 0 ? shown.map(entryOf).join("\n") : null;
};
/** Returns null when account food names are incomplete so stored items are never misclassified as poisoned. */
export function nextMemory(input: { stored: string | null | undefined; emitted: readonly string[] | undefined; accountFoodNames: readonly string[]; complete: boolean }): string | null {
  if (!input.complete) return null;
  const grounding = foodGrounding(input.accountFoodNames), stored = readStoredMemory(input.stored, grounding);
  const incoming = (input.emitted ?? []).flatMap((e) => { const p = parseMemoryEntry(e, grounding); return p ? [p] : []; });
  return incoming.length === 0 && !stored.dirty ? null : encodeMemory(mergeMemory(stored.items, incoming));
}
export const accountFoodNames = (lists: { eats: readonly string[]; avoid: readonly string[]; eatsMore: number; avoidMore: number; allNames?: readonly string[]; allNamesComplete?: boolean } | null | undefined) =>
  !lists ? { names: [], complete: false }
    : lists.allNames ? { names: lists.allNames, complete: lists.allNamesComplete === true }
    : { names: [...lists.eats, ...lists.avoid], complete: lists.eatsMore === 0 && lists.avoidMore === 0 };
