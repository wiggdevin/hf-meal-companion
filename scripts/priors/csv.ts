/** Minimal RFC 4180 CSV reader for offline FoodData Central builds. */
import { readFileSync } from "node:fs";
export function parseCsv(src: string): Record<string, string>[] {
  const rows: string[][] = [];
  let field = "", row: string[] = [], quoted = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i += 1; } else if (ch === '"') quoted = false; else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== "" || row.length) rows.push([...row, field]);
  const [header, ...body] = rows;
  return header ? body.map((cells) => Object.fromEntries(header.map((name, i) => [name, cells[i] ?? ""]))) : [];
}
export const readCsv = (path: string): Record<string, string>[] => parseCsv(readFileSync(path, "utf8"));
