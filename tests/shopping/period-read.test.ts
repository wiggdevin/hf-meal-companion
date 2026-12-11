import { describe, expect, it, vi } from "vitest";
import { PAGE_SIZE } from "@/lib/server/paged-read";
import { readAllPages } from "@/lib/shopping/period-read";

const pad = (n: number) => `r${String(n).padStart(6, "0")}`;
const rowsOf = (n: number, start = 0) => Array.from({ length: n }, (_, i) => ({ id: pad(start + i) }));

/** A table read by keyset pages: rows with an id after `after`, in id order, `limit` at most. */
function table(ids: () => string[]) {
  const calls: (string | null)[] = [];
  const page = async (after: string | null, limit: number) => {
    calls.push(after);
    const rest = ids().filter((id) => after === null || id > after).sort();
    return { data: rest.slice(0, limit).map((id) => ({ id })), error: null, count: rest.length };
  };
  return { calls, page };
}

describe("readAllPages says whether it read everything", () => {
  it("reads one short page and is complete", async () => {
    const result = await readAllPages(async () => ({ data: rowsOf(3), error: null, count: 3 }));
    expect(result.complete).toBe(true);
    expect(result.rows).toHaveLength(3);
  });

  it("reads an empty table as complete", async () => {
    const result = await readAllPages(async () => ({ data: [], error: null, count: 0 }));
    expect(result).toEqual({ rows: [], complete: true });
  });

  it("pages past the row cap by id and is complete", async () => {
    const t = table(() => rowsOf(PAGE_SIZE + 5).map((row) => row.id));
    const result = await readAllPages(t.page);
    expect(t.calls).toEqual([null, pad(PAGE_SIZE - 1)]);
    expect(result.rows).toHaveLength(PAGE_SIZE + 5);
    expect(result.complete).toBe(true);
  });

  it("a delete between pages neither skips nor repeats a row that stayed", async () => {
    let ids = rowsOf(PAGE_SIZE + 5).map((row) => row.id);
    const t = table(() => ids);
    const result = await readAllPages(async (after, limit) => {
      const reply = await t.page(after, limit);
      if (after === null) ids = ids.filter((id) => id !== pad(3)); // deleted after page one
      return reply;
    });
    const read = result.rows.map((row) => row.id);
    expect(new Set(read).size).toBe(read.length);
    expect(read).toContain(pad(PAGE_SIZE));
    expect(result.complete).toBe(true);
  });

  it("a failed second page keeps the first page and is not complete", async () => {
    const result = await readAllPages(async (after) => after === null
      ? { data: rowsOf(PAGE_SIZE), error: null, count: PAGE_SIZE + 5 }
      : { data: null, error: { message: "boom" } });
    expect(result.rows).toHaveLength(PAGE_SIZE);
    expect(result.complete).toBe(false);
  });

  it("a failed first page is not complete and holds no rows", async () => {
    const result = await readAllPages(async () => ({ data: null, error: { message: "boom" } }));
    expect(result).toEqual({ rows: [], complete: false });
  });

  it("a short page while the exact count says more is not complete", async () => {
    const result = await readAllPages(async () => ({ data: rowsOf(400), error: null, count: 1500 }));
    expect(result.rows).toHaveLength(400);
    expect(result.complete).toBe(false);
  });

  it("a reply with no count reads as before: a short page is the end", async () => {
    const result = await readAllPages(async () => ({ data: rowsOf(2), error: null }));
    expect(result.complete).toBe(true);
  });

  it("a list of exactly one full page never asks for the page past the end", async () => {
    const t = table(() => rowsOf(PAGE_SIZE).map((row) => row.id));
    const result = await readAllPages(t.page);
    expect(t.calls).toEqual([null]);
    expect(result.rows).toHaveLength(PAGE_SIZE);
    expect(result.complete).toBe(true);
  });

  it("logs the failed read's message and keeps going as incomplete", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await readAllPages(async () => ({ data: null, error: { message: "relation is gone" } }));
    expect(warn).toHaveBeenCalledWith("shopping list read stopped early:", "relation is gone");
    warn.mockRestore();
  });
});
