/**
 * The shopping list's quick paths (2026-10-02): type several items at once, and copy the list as
 * plain text for a store, a partner or Notes. Pure. No I/O. (One-tap picks: lib/shopping/pick-sources.ts.)
 */
import { RULE_MARK_LABEL, ruleMarkReason } from "@/lib/rule-mark";
import { NO_STORE_LABEL } from "@/lib/shopping/by-store";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { ShoppingLine } from "@/lib/shopping/types";

/** One add, at most: a pasted list is welcome, a pasted essay is not. */
export const MAX_QUICK_ITEMS = 20;
const MAX_NAME = 160;

const key = (name: string) => name.trim().toLocaleLowerCase().replace(/\s+/g, " ");

/** What one Add sends, what it leaves in the box, and how many typed names were already listed. */
export type QuickAddPlan = {
  items: string[];
  /** The typed items past the first `MAX_QUICK_ITEMS`, joined back for the field ("" when none). */
  rest: string;
  /** Typed names skipped because the list (or the same paste) already has them. */
  duplicates: number;
};

/** Items typed as "2 avocados, eggs; oat milk" or one per line. "and" never splits an item. */
export function planQuickAdd(text: string, existing: readonly ShoppingLine[] = []): QuickAddPlan {
  const seen = new Set(existing.map((line) => key(line.name)));
  const items: string[] = [];
  const rest: string[] = [];
  let duplicates = 0;
  for (const raw of text.split(/[,;\n]+/)) {
    const name = raw.trim().replace(/\s+/g, " ").slice(0, MAX_NAME);
    if (!name) continue;
    if (seen.has(key(name))) { duplicates += 1; continue; }
    seen.add(key(name));
    if (items.length === MAX_QUICK_ITEMS) rest.push(name);
    else items.push(name);
  }
  return { items, rest: rest.join(", "), duplicates };
}

/** The items one Add sends: at most `MAX_QUICK_ITEMS`, none already on the list. */
export function parseQuickAdd(text: string, existing: readonly ShoppingLine[] = []): string[] {
  return planQuickAdd(text, existing).items;
}

/** How a food is cooked, cut or sized: not part of what you buy. */
const DESCRIPTOR = new RegExp("^(?:cooked|raw|fresh|frozen|drained|peeled|boiled|baked|roasted|grilled|" +
  "steamed|broiled|poached|pan-fried|large|medium|small|creamy|crunchy|chopped|sliced|diced|lower sodium|" +
  "peeled & cooked|peeled & boiled|for use on a sandwich)$", "i");

/** "Sirloin steak, cooked" is bought as "Sirloin steak"; "Fat, beef tallow" stays whole. */
export function boughtName(name: string): string {
  const segments = name.split(",").map((part) => part.trim()).filter(Boolean);
  return [segments[0] ?? "", ...segments.slice(1).filter((part) => !DESCRIPTOR.test(part))].join(", ");
}

function amount(line: ShoppingLine): string {
  const grams = line.buyGrams ?? line.needGrams;
  if (grams === null) return "";
  if (line.packageGrams !== null && line.packageGrams > 0 && line.buyGrams !== null && line.buyGrams > 0) {
    const packs = Math.round(line.buyGrams / line.packageGrams);
    if (packs > 0 && Math.abs(line.buyGrams - packs * line.packageGrams) < 0.001) {
      return ` — ${Math.round(grams)} g (${packs} × ${Math.round(line.packageGrams)} g pack${packs === 1 ? "" : "s"})`;
    }
  }
  return ` — ${Math.round(grams)} g`;
}

/** A marked line keeps its mark when the list leaves the app: " (Off your rules: …)". */
function markNote(line: ShoppingLine): string {
  return line.ruleMark ? ` (${RULE_MARK_LABEL[line.ruleMark.verdict]}: ${ruleMarkReason(line.ruleMark)})` : "";
}

function formatLine(line: ShoppingLine): string {
  const box = line.checked ? "☑" : "☐";
  return `${box} ${line.name}${amount(line)}${markNote(line)}`;
}

export type ListAsTextOptions = {
  /** Saved stores used to resolve `line.storePlaceId` into named store groups (JD-011). */
  stores?: readonly Pick<SavedStore, "placeId" | "name">[];
};

export type ExportedListItem = {
  name: string;
  checked: boolean;
  grams: number | null;
  unit: "g" | null;
  packs: number | null;
  packageGrams: number | null;
  store: string | null;
};

/**
 * The list as plain text (JADOS 04a / JD-011): preserves store groups when lines carry store
 * assignments, package and gram units, and quantities on both open and checked items.
 */
export function listAsText(
  title: string,
  lines: readonly ShoppingLine[],
  options?: ListAsTextOptions,
): string {
  // Without the saved stores a group heading could only be a raw place id: keep the flat list.
  const hasStoreAssignments = lines.some((line) => Boolean(line.storePlaceId));
  if (!hasStoreAssignments || !options?.stores?.length) {
    const open = lines.filter((line) => !line.checked).map(formatLine);
    const done = lines.filter((line) => line.checked).map(formatLine);
    return [title, "", ...open, ...(done.length ? ["", "In cart", ...done] : [])].join("\n");
  }

  const storeById = new Map((options.stores ?? []).map((store) => [store.placeId, store]));
  const named = new Map<string, { label: string; lines: ShoppingLine[] }>();
  const loose: ShoppingLine[] = [];

  for (const line of lines) {
    const id = line.storePlaceId;
    if (!id) {
      loose.push(line);
      continue;
    }
    const store = storeById.get(id);
    if (!store) {
      loose.push(line);
      continue;
    }
    const label = store.name;
    const group = named.get(id);
    if (group) group.lines.push(line);
    else named.set(id, { label, lines: [line] });
  }

  const groups = [...named.entries()]
    .sort(([aId, a], [bId, b]) => a.label.localeCompare(b.label) || aId.localeCompare(bId))
    .map(([, group]) => group);
  if (loose.length) groups.push({ label: NO_STORE_LABEL, lines: loose });

  const sections = groups.map((group) => {
    const open = group.lines.filter((line) => !line.checked).map(formatLine);
    const done = group.lines.filter((line) => line.checked).map(formatLine);
    return [group.label, ...open, ...done].join("\n");
  });
  return [title, ...sections].join("\n\n");
}

const ITEM_LINE = /^([☐☑])\s+(.+)$/;
const RULE_SUFFIX = /\s+\((?:Off your rules|Check):[^)]*\)$/;
const AMOUNT_SUFFIX = /\s+—\s+(\d+)\s+(g)(?:\s+\((\d+)\s+×\s+(\d+)\s+g\s+packs?\))?$/;

/** Parses text produced by `listAsText` back into structured items for 04a round-trip checks. */
export function parseListText(text: string): { title: string; items: ExportedListItem[] } {
  const rawLines = text.split("\n");
  const title = rawLines[0] ?? "";
  const items: ExportedListItem[] = [];
  let currentStore: string | null = null;
  for (let i = 1; i < rawLines.length; i++) {
    const row = rawLines[i].trim();
    if (!row || row === "In cart") continue;
    const itemMatch = ITEM_LINE.exec(row);
    if (!itemMatch) {
      currentStore = row === NO_STORE_LABEL ? null : row;
      continue;
    }
    const checked = itemMatch[1] === "☑";
    let body = itemMatch[2].replace(RULE_SUFFIX, "");
    let grams: number | null = null;
    let unit: "g" | null = null;
    let packs: number | null = null;
    let packageGrams: number | null = null;
    const amtMatch = AMOUNT_SUFFIX.exec(body);
    if (amtMatch) {
      grams = Number(amtMatch[1]);
      unit = "g";
      packs = amtMatch[3] ? Number(amtMatch[3]) : null;
      packageGrams = amtMatch[4] ? Number(amtMatch[4]) : null;
      body = body.slice(0, amtMatch.index);
    }
    items.push({ name: body, checked, grams, unit, packs, packageGrams, store: currentStore });
  }
  return { title, items };
}
