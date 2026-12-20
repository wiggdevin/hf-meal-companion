/** SAS XPORT v5 reader for offline NHANES builds (never imported by shipped app code). */
import { readFileSync } from "node:fs";
export type XptColumn = { name: string; numeric: boolean; length: number; offset: number };
export type XptTable = { columns: XptColumn[]; rows: number; values: Map<string, (number | string | null)[]> };
const RECORD = 80;
const text = (buf: Buffer, start: number, len: number) => buf.toString("latin1", start, start + len);
export function ibmToNumber(bytes: Buffer, start: number, length: number): number | null {
  const first = bytes[start];
  let rest = 0;
  for (let i = 1; i < length; i += 1) rest |= bytes[start + i];
  if (rest === 0 && (first === 0x2e || first === 0x5f || (first >= 0x41 && first <= 0x5a))) return null;
  if (first === 0 && rest === 0) return 0;
  const sign = first & 0x80 ? -1 : 1, exponent = (first & 0x7f) - 64;
  let mantissa = 0;
  for (let i = 1; i < 8; i += 1) mantissa = mantissa * 256 + (i < length ? bytes[start + i] : 0);
  return sign * (mantissa / 2 ** 56) * 16 ** exponent;
}
function findRecord(buf: Buffer, marker: string, from: number): number {
  for (let at = from; at + RECORD <= buf.length; at += RECORD) if (text(buf, at, marker.length) === marker) return at;
  throw new Error(`xpt: header "${marker}" not found`);
}
export function readXpt(path: string, wanted?: readonly string[]): XptTable {
  const buf = readFileSync(path), hdr = findRecord(buf, "HEADER RECORD*******NAMESTR HEADER RECORD", 0);
  const count = Number(text(buf, hdr + 54, 4)), start = hdr + RECORD;
  const columns: XptColumn[] = Array.from({ length: count }, (_, i) => {
    const at = start + i * 140;
    return { numeric: buf.readInt16BE(at) === 1, length: buf.readInt16BE(at + 4),
      name: text(buf, at + 8, 8).trim(), offset: buf.readInt32BE(at + 84) };
  });
  const obsStart = Math.ceil((start + count * 140) / RECORD) * RECORD;
  const dataStart = findRecord(buf, "HEADER RECORD*******OBS     HEADER RECORD", obsStart) + RECORD;
  const rowLen = columns.reduce((s, c) => s + c.length, 0);
  const keep = wanted ? columns.filter((c) => wanted.includes(c.name)) : columns;
  const missing = (wanted ?? []).filter((n) => !columns.some((c) => c.name === n));
  if (missing.length) throw new Error(`xpt: ${path} has no column ${missing.join(", ")}`);
  const values = new Map<string, (number | string | null)[]>(keep.map((c) => [c.name, []]));
  let rows = 0;
  for (let at = dataStart; at + rowLen <= buf.length; at += rowLen) {
    let blank = true;
    for (let i = 0; i < rowLen && blank; i += 1) if (buf[at + i] !== 0x20) blank = false;
    if (blank) break;
    for (const c of keep) {
      values.get(c.name)!.push(c.numeric ? ibmToNumber(buf, at + c.offset, c.length) : text(buf, at + c.offset, c.length).trimEnd());
    }
    rows += 1;
  }
  return { columns: keep, rows, values };
}
export function numbers(table: XptTable, name: string): Float64Array {
  const col = table.values.get(name);
  if (!col) throw new Error(`xpt: column ${name} was not read`);
  return Float64Array.from(col, (v) => (typeof v === "number" ? v : NaN));
}
