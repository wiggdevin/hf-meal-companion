import { RULE_MARK_LABEL, ruleMarkReason } from "@/lib/rule-mark";
import { isCookedUnknownRaw } from "@/lib/shopping/purchase-form";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { netGrams, packBreakdown } from "@/lib/shopping/shared";
import type { ShoppingLine } from "@/lib/shopping/types";

export const MAX_QUICK_ITEMS = 20;
const NO_STORE_LABEL = "No store";
const RAW_WEIGHT_UNKNOWN = " — raw weight unknown";
const ITEM_LINE = /^([☐☑])\s+(.+)$/;
const RULE_MARK_PREFIX = /^\((?:Off your rules|Check):/;
const AMOUNT_SUFFIX = /\s+—\s+(\d+)\s+(g)(?:\s+\((\d+)\s+×\s+(\d+)\s+g\s+packs?\))?$/;
/** What a kitchen does to a food says nothing about what to buy. */
const DESCRIPTOR = /^(?:cut\s.*|(?:(?:finely|roughly|coarsely|thinly|freshly|very)\s+)*(?:chopped|sliced|diced|minced|grated|shredded|cubed|halved|quartered|julienned|crumbled|melted|softened|beaten|trimmed|pitted|rinsed|torn|juiced|zested)|to taste|divided|cooked|raw|fresh|frozen|drained|peeled|boiled|baked|roasted|grilled|steamed|broiled|poached|pan-fried|large|medium|small|creamy|crunchy|lower sodium|peeled & cooked|peeled & boiled|for use on a sandwich)$/i;

/** A comma between items. The one in "1,000 g rice" is part of its number, as no item starts with "000".
 * "8,100 g tofu" can be two items, and two items read as one could leave an avoided food unmarked, so it splits. */
const COMMA = /(?!(?<=(?<![\p{L}\d.])[1-9]\d{0,2}),0\d{2}(?!\d)),/u;
const THOUSANDS = /(?<=(?<![\p{L}\d.])[1-9]\d{0,2}),(?=0\d{2}(?!\d))/gu;
const ITEM_BREAK = new RegExp(`(?:;|${COMMA.source})+`, "u");
/** "1,5 kg rice" is one item, as no item is a bare "1". */
const DECIMAL = /(?<=(?:^|[;,\n])\s*\d{1,3}),(?=\d{1,2}\s?(?:kg|kilos?|g|grams?|l|lit(?:er|re)s?|ml|cl|dl|lbs?|pounds?|oz|ounces?)\b)/giu;
const AMOUNT = String.raw`(?!0\d)(?:(?:about|around)\s+)?(?:\d+(?:[.\/]\d+)?|an?|one|two|three|four|five|six|half(?:\s+an?)?)\s*(?:lbs?|pounds?|oz|ounces?|kgs?|kilos?|kilograms?|g|grams?|ml|l|lit(?:er|re)s?|gal|gallons?|qts?|quarts?|pints?|cups?|dozen|ct|count|cans?|tins?|bags?|box(?:es)?|bunch(?:es)?|packs?|packages?|jars?|bottles?|cartons?|loaf|loaves|heads?|pieces?|slices?)?`;
const AMOUNT_ONLY = new RegExp(`^${AMOUNT}$`, "i"), BEFORE = new RegExp(`^${AMOUNT}\\s+(?:of\\s+)?(?=\\S)`, "i"), BEHIND = new RegExp(`(?<=\\S)\\s+${AMOUNT}$`, "i");
/** "1 kg", "a dozen", "12": how much, and of no food. */
export const isAmountOnly = (text: string) => AMOUNT_ONLY.test(text.trim());
/** "2 lb chicken" and "eggs 12" by the food alone. For comparing, not for showing. */
export const withoutAmount = (name: string) => name.trim().replace(BEFORE, "").replace(BEHIND, "");
const key = (n: string) => n.trim().toLocaleLowerCase().replace(/\s+/g, " ");
const withoutWeightNote = (b: string) => b.endsWith(RAW_WEIGHT_UNKNOWN) ? b.slice(0, -RAW_WEIGHT_UNKNOWN.length) : b;

export type QuickAddPlan = { items: string[]; rest: string; duplicates: number };
export type ListAsTextOptions = { stores?: readonly Pick<SavedStore, "placeId" | "name">[]; includeRuleMarks?: boolean };
export type ExportedListItem = { name: string; checked: boolean; grams: number | null; unit: "g" | null; packs: number | null; packageGrams: number | null; store: string | null };

export function quickAddParts(text: string): { name: string; text: string }[] {
  // "1,000" loses its comma, as later readers of a name cut it at the first one.
  const tidy = (n: string) => n.replace(THOUSANDS, "").trim().replace(/\s+/g, " ").slice(0, 160);
  return text.replace(/[\s,;]*([☐☑])/g, "\n$1").split("\n").flatMap((row) => {
    const copied = ITEM_LINE.exec(row.trim());
    if (copied) { const name = tidy(readItemBody(copied[2]).name); return name ? [{ name, text: `☐ ${name}` }] : []; }
    // "Oats, 1 kg" is one item: an amount belongs to the food before it.
    return row.replace(DECIMAL, ".").split(ITEM_BREAK).map((p) => tidy(withoutWeightNote(p.trim()))).filter(Boolean).reduce<string[]>((all, name) =>
      all.length && isAmountOnly(name) && !isAmountOnly(all[all.length - 1]) ? [...all.slice(0, -1), tidy(`${all[all.length - 1]} ${name}`)] : [...all, name], []).map((name) => ({ name, text: name }));
  });
}
export function planQuickAdd(text: string, existing: readonly ShoppingLine[] = []): QuickAddPlan {
  const seen = new Set(existing.map((l) => key(l.name)));
  const items: string[] = []; const rest: string[] = []; let duplicates = 0;
  for (const { name, text: kept } of quickAddParts(text)) {
    if (seen.has(key(name))) { duplicates++; continue; }
    seen.add(key(name));
    if (items.length === MAX_QUICK_ITEMS) rest.push(kept); else items.push(name);
  }
  return { items, rest: rest.join(", "), duplicates };
}
export const parseQuickAdd = (text: string, existing: readonly ShoppingLine[] = []) => planQuickAdd(text, existing).items;
export const boughtName = (name: string) => {
  const s = name.split(COMMA).map((p) => p.trim()).filter(Boolean);
  return [s[0] ?? "", ...s.slice(1).filter((p) => !DESCRIPTOR.test(p))].join(", ");
};

const amount = (line: ShoppingLine) => {
  const g = netGrams(line);
  if (g === null) return isCookedUnknownRaw(line) ? RAW_WEIGHT_UNKNOWN : "";
  const { packs, packageGrams } = packBreakdown(line.buyGrams, line.packageGrams);
  return ` — ${Math.round(g)} g${packs !== null && packageGrams !== null ? ` (${packs} × ${packageGrams} g pack${packs === 1 ? "" : "s"})` : ""}`;
};
export function listAsText(title: string, lines: readonly ShoppingLine[], options?: ListAsTextOptions): string {
  const fmt = (l: ShoppingLine) => `${l.checked ? "☑" : "☐"} ${l.name}${amount(l)}${(options?.includeRuleMarks ?? true) && l.ruleMark ? ` (${RULE_MARK_LABEL[l.ruleMark.verdict]}: ${ruleMarkReason(l.ruleMark)})` : ""}`;
  if (!lines.some((l) => Boolean(l.storePlaceId)) || !options?.stores?.length) {
    const done = lines.filter((l) => l.checked).map(fmt);
    return [title, "", ...lines.filter((l) => !l.checked).map(fmt), ...(done.length ? ["", "In cart", ...done] : [])].join("\n");
  }
  const byId = new Map(options.stores.map((s) => [s.placeId, s]));
  const named = new Map<string, { label: string; lines: ShoppingLine[] }>(); const loose: ShoppingLine[] = [];
  for (const l of lines) {
    const store = l.storePlaceId ? byId.get(l.storePlaceId) : undefined;
    if (!store) { loose.push(l); continue; }
    (named.get(store.placeId) ?? named.set(store.placeId, { label: store.name, lines: [] }).get(store.placeId)!).lines.push(l);
  }
  const groups = [...named.entries()].sort(([aId, a], [bId, b]) => a.label.localeCompare(b.label) || aId.localeCompare(bId)).map(([, g]) => g);
  if (loose.length) groups.push({ label: NO_STORE_LABEL, lines: loose });
  return [title, ...groups.map((g) => [g.label, ...g.lines.filter((l) => !l.checked).map(fmt), ...g.lines.filter((l) => l.checked).map(fmt)].join("\n"))].join("\n\n");
}
function stripRuleSuffix(body: string): string {
  if (!body.endsWith(")")) return body;
  for (let i = body.length - 1, depth = 0; i >= 0; i--) {
    if (body[i] === ")") depth++;
    else if (body[i] === "(" && --depth === 0) return i > 0 && /\s/.test(body[i - 1]) && RULE_MARK_PREFIX.test(body.slice(i)) ? body.slice(0, i).trimEnd() : body;
  }
  return body;
}
function readItemBody(text: string): Pick<ExportedListItem, "name" | "grams" | "unit" | "packs" | "packageGrams"> {
  const body = stripRuleSuffix(text); const m = AMOUNT_SUFFIX.exec(body);
  return m ? { name: body.slice(0, m.index), grams: Number(m[1]), unit: "g", packs: m[3] ? Number(m[3]) : null, packageGrams: m[4] ? Number(m[4]) : null }
    : { name: withoutWeightNote(body), grams: null, unit: null, packs: null, packageGrams: null };
}
function isFlatInCartDivider(raw: readonly string[], idx: number, sawStore: boolean, seen: number): boolean {
  if (sawStore) return false;
  const next: string[] = [];
  for (let j = idx + 1; j < raw.length && raw[j].trim(); j++) next.push(raw[j].trim());
  return next.length > 0 && next.every((l) => l.startsWith("☑")) && (seen > 0 || (idx >= 3 && !raw[idx - 1].trim() && !raw[idx - 2].trim()));
}
/** The foods of a list copied from the app, or none when somebody wrote more into it: those lines would be lost as headings. */
export function copiedNames(text: string): string[] {
  const rows = text.trim().split(/\r?\n/).map((r) => r.trim()), item = (i: number) => ITEM_LINE.test(rows[i] ?? "");
  // A list without stores has no heading but "In cart".
  const heading = (r: string, i: number) => !rows[i - 1] && item(i + 1) && (r === "In cart" || !item(2));
  const known = rows.every((r, i) => i ? !r || item(i) || heading(r, i) : !item(0) && rows[1] === "");
  return known ? parseListText(rows.join("\n")).items.map((i) => i.name) : [];
}
export function parseListText(text: string): { title: string; items: ExportedListItem[] } {
  const raw = text.split(/\r?\n/); const items: ExportedListItem[] = [];
  let store: string | null = null; let sawStore = false;
  for (let i = 1; i < raw.length; i++) {
    const row = raw[i].trim(); if (!row) continue;
    const m = ITEM_LINE.exec(row);
    if (!m) { if (row === "In cart" && isFlatInCartDivider(raw, i, sawStore, items.length)) continue; sawStore = true; store = row === NO_STORE_LABEL ? null : row; continue; }
    items.push({ ...readItemBody(m[2]), checked: m[1] === "☑", store });
  }
  return { title: raw[0] ?? "", items };
}
