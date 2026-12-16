/**
 * Lossless shopping list export & round-trip (JADOS 04a). Pure and I/O free.
 *
 * Supports structured Markdown, CSV (RFC 4180), and JSON in addition to plain text (`listAsText`),
 * preserving store groups, aisles, quantities, units, pack counts, checked state, and notes.
 */
import { AISLES, aisleLabel, aisleOf, aisleRank, type Aisle } from "@/lib/foods/aisle";
import { NO_STORE_LABEL } from "@/lib/shopping/by-store";
import { listAsText } from "@/lib/shopping/quick-add";
import type { SavedStore } from "@/lib/shopping/saved-stores";
import type { ShoppingLine } from "@/lib/shopping/types";

export type ExportFormat = "text" | "markdown" | "csv" | "json";

export const EXPORT_FORMAT_OPTIONS: readonly { value: ExportFormat; label: string }[] = [
  { value: "text", label: "Plain text" },
  { value: "markdown", label: "Markdown" },
  { value: "csv", label: "CSV" },
  { value: "json", label: "JSON" },
];

export type StructuredExportItem = {
  name: string;
  store: string | null;
  aisle: Aisle;
  quantity: number | null;
  unit: string | null;
  packs: number | null;
  packageGrams: number | null;
  checked: boolean;
  note: string | null;
};

export type StructuredExportPayload = {
  version: 1;
  title: string;
  items: StructuredExportItem[];
};

export type StructuredExportOptions = {
  stores?: readonly Pick<SavedStore, "placeId" | "name">[];
  overrides?: ReadonlyMap<string, Aisle>;
  includeNotes?: boolean;
  includeRuleMarks?: boolean;
};

const AISLE_BY_LABEL = new Map<string, Aisle>(
  AISLES.map((entry) => [entry.label.toLowerCase(), entry.id]),
);
const AISLE_SET = new Set<string>(AISLES.map((entry) => entry.id));

function isAisle(value: string): value is Aisle {
  return AISLE_SET.has(value);
}

function resolveAisle(raw: string): Aisle {
  const trimmed = raw.trim().toLowerCase();
  if (isAisle(trimmed)) return trimmed;
  return AISLE_BY_LABEL.get(trimmed) ?? "other";
}

function packBreakdown(line: ShoppingLine): { packs: number | null; packageGrams: number | null } {
  if (line.packageGrams !== null && line.packageGrams > 0 && line.buyGrams !== null && line.buyGrams > 0) {
    const packs = Math.round(line.buyGrams / line.packageGrams);
    if (packs > 0 && Math.abs(line.buyGrams - packs * line.packageGrams) < 0.001) {
      return { packs, packageGrams: Math.round(line.packageGrams) };
    }
  }
  return { packs: null, packageGrams: null };
}

/** Builds a normalized structured export payload from shopping lines, stores, and aisle overrides. */
export function buildExportPayload(
  title: string,
  lines: readonly ShoppingLine[],
  options: StructuredExportOptions = {},
): StructuredExportPayload {
  const storeById = new Map((options.stores ?? []).map((s) => [s.placeId, s.name]));
  const includeNotes = options.includeNotes ?? true;

  const items: StructuredExportItem[] = lines.map((line) => {
    const gramsRaw = line.buyGrams ?? line.needGrams;
    const quantity = gramsRaw === null ? null : Math.round(gramsRaw);
    const unit = quantity === null ? null : "g";
    const { packs, packageGrams } = packBreakdown(line);
    const store = line.storePlaceId ? (storeById.get(line.storePlaceId) ?? null) : null;
    const aisle = aisleOf(
      { name: line.name, bundledId: line.identity?.foodDbId ?? null },
      options.overrides,
    );
    const note = includeNotes && line.note !== null && line.note !== "" ? line.note : null;

    return {
      name: line.name,
      store,
      aisle,
      quantity,
      unit,
      packs,
      packageGrams,
      checked: line.checked,
      note,
    };
  });

  // Order deterministically by store group (named stores alphabetically, unassigned last),
  // then aisle order, then open before checked, preserving relative order within each bucket.
  const ordered = items
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const aHasStore = a.item.store !== null;
      const bHasStore = b.item.store !== null;
      if (aHasStore !== bHasStore) return aHasStore ? -1 : 1;
      if (a.item.store && b.item.store) {
        const cmp = a.item.store.localeCompare(b.item.store);
        if (cmp !== 0) return cmp;
      }
      const aisleDiff = aisleRank(a.item.aisle) - aisleRank(b.item.aisle);
      if (aisleDiff !== 0) return aisleDiff;
      if (a.item.checked !== b.item.checked) return a.item.checked ? 1 : -1;
      return a.idx - b.idx;
    })
    .map(({ item }) => item);

  return { version: 1, title, items: ordered };
}

/** Exports shopping lines in the requested format (`text` | `markdown` | `csv` | `json`). */
export function exportShoppingList(
  title: string,
  lines: readonly ShoppingLine[],
  format: ExportFormat,
  options: StructuredExportOptions = {},
): string {
  if (format === "text") {
    return listAsText(title, lines, {
      stores: options.stores,
      includeRuleMarks: options.includeRuleMarks,
    });
  }
  const payload = buildExportPayload(title, lines, options);
  if (format === "markdown") return exportAsMarkdown(payload);
  if (format === "csv") return exportAsCsv(payload);
  return exportAsJson(payload);
}

// ------------------------------------------------------------------ JSON

export function exportAsJson(payload: StructuredExportPayload): string {
  return JSON.stringify(payload, null, 2);
}

export function parseJsonExport(text: string): StructuredExportPayload {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("Invalid JSON shopping export.");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("JSON shopping export must be an object.");
  }
  const record = raw as Record<string, unknown>;
  if (record.version !== 1 || typeof record.title !== "string" || !Array.isArray(record.items)) {
    throw new Error("Unsupported JSON shopping export shape.");
  }
  const items: StructuredExportItem[] = record.items.map((entry, idx) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`Invalid item at index ${idx}.`);
    }
    const row = entry as Record<string, unknown>;
    if (typeof row.name !== "string" || !row.name.trim()) {
      throw new Error(`Item at index ${idx} is missing a name.`);
    }
    const quantity = typeof row.quantity === "number" && Number.isFinite(row.quantity) && row.quantity >= 0
      ? row.quantity
      : null;
    const unit = typeof row.unit === "string" && row.unit.trim() ? row.unit.trim() : null;
    const packs = typeof row.packs === "number" && Number.isInteger(row.packs) && row.packs > 0
      ? row.packs
      : null;
    const packageGrams = typeof row.packageGrams === "number" && Number.isFinite(row.packageGrams) && row.packageGrams > 0
      ? row.packageGrams
      : null;
    return {
      name: row.name,
      store: typeof row.store === "string" && row.store.length > 0 ? row.store : null,
      aisle: typeof row.aisle === "string" ? resolveAisle(row.aisle) : "other",
      quantity,
      unit,
      packs,
      packageGrams,
      checked: Boolean(row.checked),
      note: typeof row.note === "string" && row.note.length > 0 ? row.note : null,
    };
  });
  return { version: 1, title: record.title, items };
}

// ------------------------------------------------------------------ CSV (RFC 4180)

const CSV_HEADERS = [
  "title",
  "store",
  "aisle",
  "name",
  "quantity",
  "unit",
  "packs",
  "package_grams",
  "checked",
  "note",
] as const;

function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export function exportAsCsv(payload: StructuredExportPayload): string {
  const rows: string[] = [CSV_HEADERS.join(",")];
  if (payload.items.length === 0) {
    // Emit a metadata comment-free header + empty row carrying title? No: emit header only when empty,
    // or a title comment line `# title:...`? Keeping pure RFC 4180 rows means title rides on every row;
    // for 0 items, keep just the header row (title is empty on parse unless items exist).
    return rows.join("\n");
  }
  for (const item of payload.items) {
    rows.push(
      [
        payload.title,
        item.store ?? "",
        item.aisle,
        item.name,
        item.quantity === null ? "" : String(item.quantity),
        item.unit ?? "",
        item.packs === null ? "" : String(item.packs),
        item.packageGrams === null ? "" : String(item.packageGrams),
        item.checked ? "true" : "false",
        item.note ?? "",
      ]
        .map(csvEscape)
        .join(","),
    );
  }
  return rows.join("\n");
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else if (ch === "\r" && text[i + 1] === "\n") {
        field += "\n";
        i += 1;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (inQuotes) throw new Error("Unterminated quoted field in CSV export.");
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function optionalNumber(raw: string | undefined): number | null {
  if (!raw || !raw.trim()) return null;
  const n = Number(raw.trim());
  return Number.isFinite(n) ? n : null;
}

export function parseCsvExport(text: string): StructuredExportPayload {
  const rows = parseCsvRows(text).filter((r) => !(r.length === 1 && r[0] === ""));
  if (rows.length === 0) {
    throw new Error("CSV shopping export is empty.");
  }
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const indexOf = (name: string) => header.indexOf(name);
  const nameIdx = indexOf("name");
  if (nameIdx < 0) {
    throw new Error("CSV shopping export is missing required 'name' column.");
  }

  let title = "";
  const items: StructuredExportItem[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const col = (name: string): string => {
      const idx = indexOf(name);
      return idx >= 0 && idx < r.length ? r[idx] : "";
    };
    if (i === 1) title = col("title");
    const name = col("name");
    if (!name) continue;
    const storeRaw = col("store");
    const quantity = optionalNumber(col("quantity"));
    const unitRaw = col("unit").trim();
    const packs = optionalNumber(col("packs"));
    const packageGrams = optionalNumber(col("package_grams"));
    const checkedRaw = col("checked").trim().toLowerCase();
    const noteRaw = col("note");

    items.push({
      name,
      store: storeRaw.length > 0 ? storeRaw : null,
      aisle: resolveAisle(col("aisle")),
      quantity,
      unit: unitRaw.length > 0 ? unitRaw : null,
      packs: packs !== null && Number.isInteger(packs) && packs > 0 ? packs : null,
      packageGrams: packageGrams !== null && packageGrams > 0 ? packageGrams : null,
      checked: checkedRaw === "true" || checkedRaw === "1" || checkedRaw === "yes",
      note: noteRaw.length > 0 ? noteRaw : null,
    });
  }
  return { version: 1, title, items };
}

// ------------------------------------------------------------------ Markdown

const MD_META_PREFIX = "<!-- jados-item:";
const MD_META_SUFFIX = " -->";

/** Encodes a lossless JSON metadata comment while keeping Markdown human-readable. */
function encodeMarkdownItem(item: StructuredExportItem): string {
  const box = item.checked ? "x" : " ";
  let qtyPart = "";
  if (item.quantity !== null && item.unit) {
    qtyPart = ` — ${item.quantity} ${item.unit}`;
    if (item.packs !== null && item.packageGrams !== null) {
      qtyPart += ` (${item.packs} × ${item.packageGrams} g pack${item.packs === 1 ? "" : "s"})`;
    }
  }
  const notePart = item.note ? ` · _${item.note.replace(/\r?\n/g, " ")}_` : "";
  const meta = JSON.stringify({
    name: item.name,
    store: item.store,
    aisle: item.aisle,
    quantity: item.quantity,
    unit: item.unit,
    packs: item.packs,
    packageGrams: item.packageGrams,
    checked: item.checked,
    note: item.note,
  }).replaceAll("--", "\\u002d\\u002d");
  return `- [${box}] ${item.name}${qtyPart}${notePart} ${MD_META_PREFIX}${meta}${MD_META_SUFFIX}`;
}

export function exportAsMarkdown(payload: StructuredExportPayload): string {
  const out: string[] = [];
  out.push(`# ${payload.title || "Shopping list"}`);
  if (payload.title === "") {
    out.push(`<!-- jados-title:${JSON.stringify("")} -->`);
  } else {
    out.push(`<!-- jados-title:${JSON.stringify(payload.title).replaceAll("--", "\\u002d\\u002d")} -->`);
  }

  // Group by store, then aisle.
  const storeGroups = new Map<string, { label: string; aisles: Map<Aisle, StructuredExportItem[]> }>();
  for (const item of payload.items) {
    const storeKey = item.store === null ? "__none__" : `s:${item.store}`;
    let storeGroup = storeGroups.get(storeKey);
    if (!storeGroup) {
      storeGroup = { label: item.store ?? NO_STORE_LABEL, aisles: new Map() };
      storeGroups.set(storeKey, storeGroup);
    }
    const aisleItems = storeGroup.aisles.get(item.aisle) ?? [];
    aisleItems.push(item);
    storeGroup.aisles.set(item.aisle, aisleItems);
  }

  for (const storeGroup of storeGroups.values()) {
    out.push("");
    out.push(`## ${storeGroup.label}`);
    for (const [aisle, aisleItems] of storeGroup.aisles.entries()) {
      out.push("");
      out.push(`### ${aisleLabel(aisle)}`);
      for (const item of aisleItems) {
        out.push(encodeMarkdownItem(item));
      }
    }
  }

  return out.join("\n");
}

const MD_TITLE_RE = /^<!-- jados-title:(.+) -->$/;
const MD_CHECK_RE = /^-\s+\[([ xX])\]\s+(.+)$/;

export function parseMarkdownExport(text: string): StructuredExportPayload {
  const lines = text.split(/\r?\n/);
  let title = "";
  let sawExplicitTitle = false;
  let currentStore: string | null = null;
  let currentAisle: Aisle = "other";
  const items: StructuredExportItem[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const titleMeta = MD_TITLE_RE.exec(line);
    if (titleMeta) {
      try {
        const parsed = JSON.parse(titleMeta[1]);
        if (typeof parsed === "string") {
          title = parsed;
          sawExplicitTitle = true;
        }
      } catch {
        // Fallback to heading title.
      }
      continue;
    }

    if (line.startsWith("# ") && !sawExplicitTitle) {
      title = line.slice(2).trim();
      continue;
    }
    if (line.startsWith("## ")) {
      const heading = line.slice(3).trim();
      currentStore = heading === NO_STORE_LABEL ? null : heading;
      continue;
    }
    if (line.startsWith("### ")) {
      currentAisle = resolveAisle(line.slice(4));
      continue;
    }

    const checkMatch = MD_CHECK_RE.exec(line);
    if (!checkMatch) continue;
    const checked = checkMatch[1].toLowerCase() === "x";
    const body = checkMatch[2];
    const metaStart = body.lastIndexOf(MD_META_PREFIX);
    if (metaStart >= 0 && body.endsWith(MD_META_SUFFIX)) {
      const jsonText = body.slice(metaStart + MD_META_PREFIX.length, -MD_META_SUFFIX.length);
      try {
        const parsed = JSON.parse(jsonText) as Partial<StructuredExportItem>;
        if (typeof parsed.name === "string" && parsed.name.length > 0) {
          items.push({
            name: parsed.name,
            store: typeof parsed.store === "string" && parsed.store.length > 0 ? parsed.store : null,
            aisle: typeof parsed.aisle === "string" ? resolveAisle(parsed.aisle) : currentAisle,
            quantity: typeof parsed.quantity === "number" && Number.isFinite(parsed.quantity) ? parsed.quantity : null,
            unit: typeof parsed.unit === "string" && parsed.unit.length > 0 ? parsed.unit : null,
            packs: typeof parsed.packs === "number" && Number.isInteger(parsed.packs) && parsed.packs > 0 ? parsed.packs : null,
            packageGrams: typeof parsed.packageGrams === "number" && Number.isFinite(parsed.packageGrams) && parsed.packageGrams > 0 ? parsed.packageGrams : null,
            checked,
            note: typeof parsed.note === "string" && parsed.note.length > 0 ? parsed.note : null,
          });
          continue;
        }
      } catch {
        // Fall through to plain Markdown parsing below.
      }
    }

    // Fallback parser for hand-edited Markdown checklists without metadata comments.
    const qtyMatch = /\s+—\s+(\d+(?:\.\d+)?)\s+([a-zA-Z]+)(?:\s+\((\d+)\s+×\s+(\d+)\s+g\s+packs?\))?$/.exec(body);
    if (qtyMatch) {
      items.push({
        name: body.slice(0, qtyMatch.index).trim(),
        store: currentStore,
        aisle: currentAisle,
        quantity: Number(qtyMatch[1]),
        unit: qtyMatch[2],
        packs: qtyMatch[3] ? Number(qtyMatch[3]) : null,
        packageGrams: qtyMatch[4] ? Number(qtyMatch[4]) : null,
        checked,
        note: null,
      });
    } else {
      items.push({
        name: body.trim(),
        store: currentStore,
        aisle: currentAisle,
        quantity: null,
        unit: null,
        packs: null,
        packageGrams: null,
        checked,
        note: null,
      });
    }
  }

  return { version: 1, title, items };
}

export function parseShoppingExport(
  text: string,
  format: "markdown" | "csv" | "json",
): StructuredExportPayload {
  if (format === "json") return parseJsonExport(text);
  if (format === "csv") return parseCsvExport(text);
  return parseMarkdownExport(text);
}
