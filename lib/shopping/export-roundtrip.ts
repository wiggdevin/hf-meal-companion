// Lossless shopping list export & round-trip (text, Markdown, CSV RFC 4180, JSON).
import { AISLES, aisleLabel, aisleOf, aisleRank, type Aisle } from "@/lib/foods/aisle";
import { NO_STORE_LABEL } from "@/lib/shopping/by-store";
import { listAsText } from "@/lib/shopping/quick-add";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import { finite, packBreakdown, positiveNum } from "@/lib/shopping/shared";
import type { ShoppingLine } from "@/lib/shopping/types";

export type ExportFormat = "text" | "markdown" | "csv" | "json";
export const EXPORT_FORMAT_OPTIONS: readonly { value: ExportFormat; label: string }[] = [
  { value: "text", label: "Plain text" }, { value: "markdown", label: "Markdown" }, { value: "csv", label: "CSV" }, { value: "json", label: "JSON" },
];
export type StructuredExportItem = { name: string; store: string | null; aisle: Aisle; quantity: number | null; unit: string | null; packs: number | null; packageGrams: number | null; checked: boolean; note: string | null };
export type StructuredExportPayload = { version: 1; title: string; items: StructuredExportItem[] };
export type StructuredExportOptions = { stores?: readonly Pick<SavedStore, "placeId" | "name">[]; overrides?: ReadonlyMap<string, Aisle>; includeNotes?: boolean; includeRuleMarks?: boolean };

const AISLE_BY_LABEL = new Map<string, Aisle>(AISLES.map((e) => [e.label.toLowerCase(), e.id]));
const AISLE_SET = new Set<string>(AISLES.map((e) => e.id));
const resolveAisle = (raw: string): Aisle => { const k = raw.trim().toLowerCase(); return AISLE_SET.has(k) ? k as Aisle : AISLE_BY_LABEL.get(k) ?? "other"; };
const nonEmpty = (v: unknown) => typeof v === "string" && v.length > 0 ? v : null;
const normalizeItem = (r: Partial<Record<keyof StructuredExportItem, unknown>>, fallbackAisle: Aisle = "other", nonNeg = true): StructuredExportItem => ({
  name: String(r.name), store: nonEmpty(r.store), aisle: typeof r.aisle === "string" ? resolveAisle(r.aisle) : fallbackAisle,
  quantity: finite(r.quantity) && (!nonNeg || r.quantity >= 0) ? r.quantity : null,
  unit: typeof r.unit === "string" && r.unit.trim() ? r.unit.trim() : null,
  packs: typeof r.packs === "number" && Number.isInteger(r.packs) && r.packs > 0 ? r.packs : null,
  packageGrams: positiveNum(r.packageGrams) ? r.packageGrams : null, checked: Boolean(r.checked), note: nonEmpty(r.note),
});

export function buildExportPayload(title: string, lines: readonly ShoppingLine[], opts: StructuredExportOptions = {}): StructuredExportPayload {
  const storeById = new Map((opts.stores ?? []).map((s) => [s.placeId, s.name]));
  const items = lines.map((line, idx) => {
    const raw = line.buyGrams ?? line.needGrams;
    const quantity = raw === null ? null : Math.round(raw);
    return { idx, item: {
      name: line.name, store: line.storePlaceId ? (storeById.get(line.storePlaceId) ?? null) : null,
      aisle: aisleOf({ name: line.name, bundledId: line.identity?.foodDbId ?? null }, opts.overrides),
      quantity, unit: quantity === null ? null : "g", ...packBreakdown(line.buyGrams, line.packageGrams),
      checked: line.checked, note: (opts.includeNotes ?? true) && line.note ? line.note : null,
    } satisfies StructuredExportItem };
  }).sort((a, b) => {
    const as = a.item.store !== null; const bs = b.item.store !== null;
    if (as !== bs) return as ? -1 : 1;
    return (a.item.store && b.item.store ? a.item.store.localeCompare(b.item.store) : 0)
      || aisleRank(a.item.aisle) - aisleRank(b.item.aisle) || Number(a.item.checked) - Number(b.item.checked) || a.idx - b.idx;
  }).map(({ item }) => item);
  return { version: 1, title, items };
}
export function exportShoppingList(title: string, lines: readonly ShoppingLine[], format: ExportFormat, opts: StructuredExportOptions = {}): string {
  if (format === "text") return listAsText(title, lines, { stores: opts.stores, includeRuleMarks: opts.includeRuleMarks });
  const p = buildExportPayload(title, lines, opts);
  return format === "markdown" ? exportAsMarkdown(p) : format === "csv" ? exportAsCsv(p) : exportAsJson(p);
}

export const exportAsJson = (p: StructuredExportPayload) => JSON.stringify(p, null, 2);
export function parseJsonExport(text: string): StructuredExportPayload {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error("Invalid JSON shopping export."); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("JSON shopping export must be an object.");
  const rec = raw as Record<string, unknown>;
  if (rec.version !== 1 || typeof rec.title !== "string" || !Array.isArray(rec.items)) throw new Error("Unsupported JSON shopping export shape.");
  const items = rec.items.map((e, i) => {
    if (!e || typeof e !== "object" || Array.isArray(e)) throw new Error(`Invalid item at index ${i}.`);
    const row = e as Record<string, unknown>;
    if (typeof row.name !== "string" || !row.name.trim()) throw new Error(`Item at index ${i} is missing a name.`);
    return normalizeItem(row);
  });
  return { version: 1, title: rec.title, items };
}

const CSV_HEADERS = ["title", "store", "aisle", "name", "quantity", "unit", "packs", "package_grams", "checked", "note"] as const;
const csvEsc = (v: unknown) => { const s = String(v ?? ""); return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
const optNum = (raw: string | undefined) => raw?.trim() && Number.isFinite(Number(raw.trim())) ? Number(raw.trim()) : null;
export const exportAsCsv = (p: StructuredExportPayload) => [
  CSV_HEADERS.join(","),
  ...p.items.map((i) => [p.title, i.store, i.aisle, i.name, i.quantity, i.unit, i.packs, i.packageGrams, i.checked ? "true" : "false", i.note].map(csvEsc).join(",")),
].join("\n");

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let field = ""; let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else if (ch === "\r" && text[i + 1] === "\n") { field += "\n"; i++; }
      else field += ch;
    } else if (ch === '"' && !field.length) quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\r" || ch === "\n") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(field); rows.push(row); row = []; field = ""; }
    else field += ch;
  }
  if (quoted) throw new Error("Unterminated quoted field in CSV export.");
  if (field.length || row.length) rows.push([...row, field]);
  return rows;
}
export function parseCsvExport(text: string): StructuredExportPayload {
  const rows = parseCsvRows(text).filter((r) => !(r.length === 1 && r[0] === ""));
  if (!rows.length) throw new Error("CSV shopping export is empty.");
  const header = rows[0].map((h) => h.trim().toLowerCase());
  if (!header.includes("name")) throw new Error("CSV shopping export is missing required 'name' column.");
  let title = ""; const items: StructuredExportItem[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const col = (n: string) => { const idx = header.indexOf(n); return idx >= 0 && idx < r.length ? r[idx] : ""; };
    if (i === 1) title = col("title");
    const name = col("name");
    if (!name) continue;
    const ch = col("checked").trim().toLowerCase();
    items.push(normalizeItem({ name, store: col("store"), aisle: col("aisle"), quantity: optNum(col("quantity")), unit: col("unit"), packs: optNum(col("packs")), packageGrams: optNum(col("package_grams")), checked: ch === "true" || ch === "1" || ch === "yes", note: col("note") }, "other", false));
  }
  return { version: 1, title, items };
}

const MD_PREFIX = "<!-- jados-item:";
const MD_SUFFIX = " -->";
const mdJson = (v: unknown) => JSON.stringify(v).replaceAll("--", "\\u002d\\u002d");
export function exportAsMarkdown(p: StructuredExportPayload): string {
  const out = [`# ${p.title || "Shopping list"}`, `<!-- jados-title:${mdJson(p.title)} -->`];
  const groups = new Map<string, { label: string; aisles: Map<Aisle, StructuredExportItem[]> }>();
  for (const item of p.items) {
    const sk = item.store === null ? "__none__" : `s:${item.store}`;
    const g = groups.get(sk) ?? { label: item.store ?? NO_STORE_LABEL, aisles: new Map() };
    g.aisles.set(item.aisle, [...(g.aisles.get(item.aisle) ?? []), item]);
    groups.set(sk, g);
  }
  for (const g of groups.values()) {
    out.push("", `## ${g.label}`);
    for (const [aisle, aisleItems] of g.aisles) {
      out.push("", `### ${aisleLabel(aisle)}`);
      for (const i of aisleItems) {
        const pack = i.packs !== null && i.packageGrams !== null ? ` (${i.packs} × ${i.packageGrams} g pack${i.packs === 1 ? "" : "s"})` : "";
        const qty = i.quantity !== null && i.unit ? ` — ${i.quantity} ${i.unit}${pack}` : "";
        const note = i.note ? ` · _${i.note.replace(/\r?\n/g, " ")}_` : "";
        out.push(`- [${i.checked ? "x" : " "}] ${i.name}${qty}${note} ${MD_PREFIX}${mdJson(i)}${MD_SUFFIX}`);
      }
    }
  }
  return out.join("\n");
}
export function parseMarkdownExport(text: string): StructuredExportPayload {
  let title = ""; let sawTitle = false; let store: string | null = null; let aisle: Aisle = "other";
  const items: StructuredExportItem[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const tm = /^<!-- jados-title:(.+) -->$/.exec(line);
    if (tm) { try { const v = JSON.parse(tm[1]); if (typeof v === "string") { title = v; sawTitle = true; } } catch { /* fallback */ } continue; }
    if (line.startsWith("# ") && !sawTitle) { title = line.slice(2).trim(); continue; }
    if (line.startsWith("## ")) { const h = line.slice(3).trim(); store = h === NO_STORE_LABEL ? null : h; continue; }
    if (line.startsWith("### ")) { aisle = resolveAisle(line.slice(4)); continue; }
    const cm = /^-\s+\[([ xX])\]\s+(.+)$/.exec(line);
    if (!cm) continue;
    const checked = cm[1].toLowerCase() === "x"; const body = cm[2];
    const start = body.lastIndexOf(MD_PREFIX);
    if (start >= 0 && body.endsWith(MD_SUFFIX)) {
      try {
        const parsed = JSON.parse(body.slice(start + MD_PREFIX.length, -MD_SUFFIX.length)) as Partial<StructuredExportItem>;
        if (typeof parsed.name === "string" && parsed.name.length > 0) { items.push(normalizeItem({ ...parsed, checked }, aisle, false)); continue; }
      } catch { /* fallback */ }
    }
    const qm = /\s+—\s+(\d+(?:\.\d+)?)\s+([a-zA-Z]+)(?:\s+\((\d+)\s+×\s+(\d+)\s+g\s+packs?\))?$/.exec(body);
    items.push(normalizeItem(qm
      ? { name: body.slice(0, qm.index).trim(), store, aisle, quantity: Number(qm[1]), unit: qm[2], packs: qm[3] ? Number(qm[3]) : null, packageGrams: qm[4] ? Number(qm[4]) : null, checked }
      : { name: body.trim(), store, aisle, checked }, aisle, false));
  }
  return { version: 1, title, items };
}
export const parseShoppingExport = (text: string, format: "markdown" | "csv" | "json") =>
  format === "json" ? parseJsonExport(text) : format === "csv" ? parseCsvExport(text) : parseMarkdownExport(text);
