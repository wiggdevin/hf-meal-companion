/** Adaptive date-window and ID-batch readers that split full pages instead of truncating at max_rows. */
export const ROW_CAP = 1000;
export const CHUNK_DAYS = 180;
export const ID_BATCH = 100;
const DAY_MS = 86_400_000;

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const spanDays = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

export async function readByDateChunks<T>(
  from: string, to: string, fetch: (from: string, to: string) => Promise<T[]>, chunkDays = CHUNK_DAYS,
): Promise<T[]> {
  async function read(start: string, end: string): Promise<T[]> {
    const rows = await fetch(start, end);
    if (rows.length < ROW_CAP) return rows;
    const span = spanDays(start, end);
    if (span === 0) throw new Error(`More than ${ROW_CAP - 1} rows on ${start}; refusing to truncate`);
    const mid = addDays(start, Math.floor(span / 2));
    return [...await read(start, mid), ...await read(addDays(mid, 1), end)];
  }
  const out: T[] = [];
  for (let start = from; start <= to; start = addDays(start, chunkDays)) {
    const end = addDays(start, chunkDays - 1) < to ? addDays(start, chunkDays - 1) : to;
    out.push(...await read(start, end));
  }
  return out;
}

export async function readByIdBatches<K, T>(
  ids: readonly K[], fetch: (batch: K[]) => Promise<T[]>, batchSize = ID_BATCH,
): Promise<T[]> {
  async function read(batch: K[]): Promise<T[]> {
    const rows = await fetch(batch);
    if (rows.length < ROW_CAP) return rows;
    if (batch.length === 1) throw new Error(`More than ${ROW_CAP - 1} rows for one id; refusing to truncate`);
    const mid = Math.ceil(batch.length / 2);
    return [...await read(batch.slice(0, mid)), ...await read(batch.slice(mid))];
  }
  const unique = [...new Set(ids)];
  const out: T[] = [];
  for (let i = 0; i < unique.length; i += batchSize) out.push(...await read(unique.slice(i, i + batchSize)));
  return out;
}
