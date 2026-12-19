const FORMULA_LEAD = /^(?:[\t\r\n]|\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/;
const MUST_QUOTE = /[",\r\n]/;
export function escapeCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw = typeof value === "string" ? value : String(value);
  const guarded = FORMULA_LEAD.test(raw) ? `'${raw}` : raw;
  if (!MUST_QUOTE.test(guarded)) return guarded;
  return `"${guarded.replace(/"/g, '""')}"`;
}
export function toCsv(rows: Record<string, unknown>[], columns: string[]): string {
  const lines = [columns.map(escapeCell).join(",")];
  for (const row of rows) lines.push(columns.map((c) => escapeCell(row[c])).join(","));
  return `${lines.join("\r\n")}\r\n`;
}
export const ODBL_NOTICE =
  "Data from Open Food Facts, licensed under the Open Database License (ODbL).";
export function csvDocument(
  header: string[],
  rows: readonly (string | number | null)[][],
  notices: readonly string[] = []
): string {
  const lines = [header.map(escapeCell).join(",")];
  for (const row of rows) lines.push(row.map(escapeCell).join(","));
  for (const notice of notices) lines.push(`# ${notice}`);
  return `${lines.join("\r\n")}\r\n`;
}
