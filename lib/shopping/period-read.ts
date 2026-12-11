import { PAGE_SIZE } from "@/lib/server/paged-read";

/**
 * A paged read of one table that says whether it read everything (Phase 20 1a, ticket 05).
 *
 * Pages are keyset pages on the row id (`id > after`, ordered by id, at most `PAGE_SIZE`): the id
 * never changes, so a rename, insert or delete between two pages can neither repeat nor skip a row
 * that existed through the read (an offset page on a mutable sort could do both and still look
 * complete). The read answers `complete: false`, keeping the rows read so far, for:
 *   - a failed page, or
 *   - a short page while the exact `count` of that same request (rows after `after`) says more exist.
 * A fake or older client that returns no `count` is read as it always was: a short page is the end.
 */
export type PagedRead<T> = { rows: T[]; complete: boolean };
export type PageOf<T> = { data: T[] | null; error: { message: string } | null; count?: number | null };

export async function readAllPages<T extends { id?: unknown }>(
  page: (after: string | null, limit: number) => PromiseLike<PageOf<T>>,
): Promise<PagedRead<T>> {
  const rows: T[] = [];
  let after: string | null = null;
  try {
    for (;;) {
      const result = await page(after, PAGE_SIZE);
      if (result.error) throw new Error(result.error.message);
      const got = result.data ?? [];
      rows.push(...got);
      if (got.length < PAGE_SIZE) {
        const cutOff = typeof result.count === "number" && got.length < result.count;
        return { rows, complete: !cutOff };
      }
      // A full page whose count says it was the last: never ask for the empty page past the end.
      if (typeof result.count === "number" && result.count <= got.length) return { rows, complete: true };
      after = String(got[got.length - 1].id);
    }
  } catch (error) {
    // The message only: it names the failed read, never the account.
    console.warn("shopping list read stopped early:",
      error instanceof Error ? error.message : "unknown");
    return { rows, complete: false };
  }
}
