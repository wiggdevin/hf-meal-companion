import { PAGE_SIZE } from "@/lib/server/paged-read";

export type PagedRead<T> = { rows: T[]; complete: boolean };
export type PageOf<T> = { data: T[] | null; error: { message: string } | null; count?: number | null };

/** Keyset-paged read on row id; returns complete=false on failure or truncated count. */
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
        return { rows, complete: !(typeof result.count === "number" && got.length < result.count) };
      }
      if (typeof result.count === "number" && result.count <= got.length) return { rows, complete: true };
      after = String(got[got.length - 1].id);
    }
  } catch (error) {
    console.warn("shopping list read stopped early:", error instanceof Error ? error.message : "unknown");
    return { rows, complete: false };
  }
}
