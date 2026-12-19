// All-or-nothing multi-row readers past PostgREST's 1000-row cap (no server-only; used by tsx scripts).
export const PAGE_SIZE = 1000;
export const MAX_PAGES = 5_000;
export const IN_CHUNK_SIZE = 150;

type PageResult<T> = { data: T[] | null; error: { message: string } | null };

export function chunk<T>(items: readonly T[], size = IN_CHUNK_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Pages `.range(from, to)` inclusively with a caller-supplied unique `.order()`. Throws on first error. */
export async function fetchAllRows<T>(page: (from: number, to: number) => PromiseLike<PageResult<T>>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const from = i * PAGE_SIZE;
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < PAGE_SIZE) return out;
  }
  throw new Error(`fetchAllRows: exceeded ${MAX_PAGES} pages — the paging contract likely broke`);
}

/** Keyset reads of at most `want` rows. Throws on first error. */
export async function fetchUpTo<T>(
  want: number, page: (after: T | null, size: number) => PromiseLike<PageResult<T>>,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; out.length < want; i += 1) {
    if (i >= MAX_PAGES) throw new Error(`fetchUpTo: exceeded ${MAX_PAGES} pages — the paging contract likely broke`);
    const size = Math.min(PAGE_SIZE, want - out.length);
    const { data, error } = await page(out.at(-1) ?? null, size);
    if (error) throw new Error(error.message);
    const rows = (data ?? []).slice(0, size);
    out.push(...rows);
    if (rows.length < size) break;
  }
  return out;
}

/** Pages each `.in(...)` chunk sequentially; throws on first error. */
export async function fetchAllChunked<K, T>(
  keys: readonly K[],
  pageForChunk: (chunk: K[], from: number, to: number) => PromiseLike<PageResult<T>>,
  size = IN_CHUNK_SIZE,
): Promise<T[]> {
  const out: T[] = [];
  for (const batch of chunk(keys, size)) out.push(...await fetchAllRows<T>((from, to) => pageForChunk(batch, from, to)));
  return out;
}

/** Reads by unique key in `.in(...)` chunks; throws if any chunk hits PAGE_SIZE or errors. */
export async function fetchByKeyChunks<K, T>(
  keys: readonly K[], readChunk: (chunk: K[]) => PromiseLike<PageResult<T>>, size = IN_CHUNK_SIZE,
): Promise<T[]> {
  const out: T[] = [];
  for (const batch of chunk(keys, size)) {
    const { data, error } = await readChunk(batch);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    if (rows.length >= PAGE_SIZE) throw new Error("fetchByKeyChunks: a chunk filled a page — the key is not unique");
    out.push(...rows);
  }
  return out;
}
