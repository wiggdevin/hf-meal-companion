import type { adminClient } from "@/lib/server/admin";
import { BACKUP_TABLES, type BackupTable } from "@/lib/server/backup-tables";

type Admin = ReturnType<typeof adminClient>;
export const PAGE = 1000;
export const PART_MAX_BYTES = 32 * 1024 * 1024;
export const PART_FORMAT = "user-table-export-v2-part";
export const MANIFEST_FORMAT = "user-table-export-v2";
export type BackupCursor = { table: string | null; after: string[] | null; part: number; parts: string[]; bytes: number };
export const START: BackupCursor = { table: BACKUP_TABLES[0].name, after: null, part: 1, parts: [], bytes: 0 };
export const serializeCursor = (cursor: BackupCursor): string => JSON.stringify(cursor);
const tableNamed = (name: string): BackupTable => {
  const found = BACKUP_TABLES.find((t) => t.name === name);
  if (!found) throw new Error(`backup: unknown table ${name}`);
  return found;
};
export function parseCursor(text: string | null): BackupCursor | null {
  if (!text) return null;
  try {
    const c = JSON.parse(text) as Record<string, unknown>;
    const tableOk = c.table === null || (typeof c.table === "string" && BACKUP_TABLES.some((t) => t.name === c.table));
    const afterOk = c.after === null || (Array.isArray(c.after) && c.after.every((v) => typeof v === "string"));
    const partsOk = Array.isArray(c.parts) && c.parts.every((v) => typeof v === "string");
    if (!tableOk || !afterOk || !partsOk || !Number.isInteger(c.part) || (c.part as number) < 1
      || (c.parts as string[]).length !== (c.part as number) - 1 || !Number.isInteger(c.bytes) || (c.bytes as number) < 0) return null;
    const table = c.table as string | null; const after = c.after as string[] | null;
    if (after && (table === null || after.length !== tableNamed(table).key.length)) return null;
    return { table, after, part: c.part as number, parts: [...(c.parts as string[])], bytes: c.bytes as number };
  } catch { return null; }
}
export function partPath(date: string, part: number, run: string): string {
  if (!/^[0-9a-f-]{36}$/.test(run)) throw new Error("backup: a part path needs the run's uuid");
  return `meal-companion/${date}/part-${String(part).padStart(4, "0")}-${run}.json`;
}
export const manifestPath = (date: string): string => `meal-companion/${date}.json`;
const qVal = (v: string) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
export const afterFilter = (key: readonly string[], vals: readonly string[]): string =>
  key.map((col, i) => {
    const gt = `${col}.gt.${qVal(vals[i])}`;
    return i === 0 ? gt : `and(${[...key.slice(0, i).map((p, j) => `${p}.eq.${qVal(vals[j])}`), gt].join(",")})`;
  }).join(",");
const keyOf = (table: BackupTable, row: Record<string, unknown>) => table.key.map((col) => {
  const v = row[col];
  if (typeof v === "string" || typeof v === "number" || typeof v === "bigint") return String(v);
  throw new Error(`backup: ${table.name}.${col} is not a key value`);
});
async function keysetPage(db: Admin, table: BackupTable, after: string[] | null) {
  let query = db.from(table.name).select("*");
  if (after) query = table.key.length === 1 ? query.gt(table.key[0], after[0]) : query.or(afterFilter(table.key, after));
  for (const col of table.key) query = query.order(col);
  const { data, error } = await query.limit(PAGE);
  if (error) throw new Error(`${table.name}: ${error.message}`);
  const rows = (data ?? []) as Record<string, unknown>[];
  if (after && rows.length > 0 && keyOf(table, rows[0]).join("\u0000") === after.join("\u0000")) {
    throw new Error(`${table.name}: the page after a key repeats it; the keyset filter was ignored`);
  }
  return rows;
}
export type PartOptions = { passStartedAt: Date; deadline: number; maxBytes?: number; now?: () => number };
export async function* partText(db: Admin, cursor: BackupCursor, options: PartOptions, progress: { next?: BackupCursor }): AsyncGenerator<string> {
  if (cursor.table === null) throw new Error("backup: every table has been read already");
  const now = options.now ?? Date.now;
  const maxBytes = options.maxBytes ?? PART_MAX_BYTES;
  yield `{"format":${JSON.stringify(PART_FORMAT)},"consistency":"keyset","pass_started_at":${JSON.stringify(options.passStartedAt.toISOString())},"taken_at":${JSON.stringify(new Date(now()).toISOString())},"part":${cursor.part},"tables":{`;
  let bytes = 0; let pages = 0; let written = 0; let after = cursor.after;
  const endHere = (table: string | null) => { progress.next = { table, after: table ? after : null, part: cursor.part + 1, parts: cursor.parts, bytes: cursor.bytes }; };
  const first = BACKUP_TABLES.findIndex((t) => t.name === cursor.table);
  for (let i = first; i < BACKUP_TABLES.length; i += 1) {
    const table = BACKUP_TABLES[i];
    yield `${i === first ? "" : ","}${JSON.stringify(table.name)}:[`;
    let firstRow = true;
    for (;;) {
      if (pages > 0 && now() >= options.deadline) { endHere(table.name); yield "]}}"; return; }
      const rows = await keysetPage(db, table, after); pages += 1;
      const texts: string[] = []; let full = false;
      for (const row of rows) {
        const text = JSON.stringify(row); const size = Buffer.byteLength(text) + 1;
        if (written > 0 && bytes + size > maxBytes) { full = true; break; }
        texts.push(text); bytes += size; written += 1; after = keyOf(table, row);
      }
      if (texts.length > 0) { yield `${firstRow ? "" : ","}${texts.join(",")}`; firstRow = false; }
      if (full) { endHere(table.name); yield "]}}"; return; }
      if (rows.length < PAGE) break;
    }
    yield "]"; after = null;
  }
  endHere(null); yield "}}";
}
export function byteStream(pieces: AsyncGenerator<string>, sent: { bytes: number }, stop: { stopped: boolean }): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (stop.stopped) { controller.error(new Error("backup: the run hit its hard stop")); await pieces.return(undefined); return; }
      const next = await pieces.next();
      if (next.done) { controller.close(); return; }
      const bytes = encoder.encode(next.value); sent.bytes += bytes.byteLength; controller.enqueue(bytes);
    },
    async cancel() { await pieces.return(undefined); },
  });
}
export const manifestText = (cursor: BackupCursor, passStartedAt: Date, finishedAt: Date): string => JSON.stringify({
  format: MANIFEST_FORMAT, consistency: "keyset", pass_started_at: passStartedAt.toISOString(),
  finished_at: finishedAt.toISOString(), bytes: cursor.bytes, tables: BACKUP_TABLES.map((t) => t.name), parts: cursor.parts,
});
