import type { SupabaseClient } from "@supabase/supabase-js";
import { vi } from "vitest";

export const HASH_A = `\\x${"a".repeat(64)}`;
export const HASH_B = `\\x${"b".repeat(64)}`;
export const JUDGED_AT = "2026-09-19T12:00:00.000Z";
export const EMPTY_CURSOR = { version: 1, catalogAfter: 0, catalogDone: false, userFoodAfter: "", userFoodsDone: false } as const;
type DbError = { message: string } | null;

export function makeFacetAdmin(existing: unknown[] = [], writeError: DbError = null, facetReadError: DbError = null) {
  const upsert = vi.fn(async (_rows: unknown, _options?: unknown) => ({ data: null, error: writeError }));
  const chain = (resp: () => unknown) => {
    const q = { eq: vi.fn(), in: vi.fn(), or: vi.fn(), order: vi.fn(), range: vi.fn(),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(resp()).then(resolve) };
    for (const name of ["eq", "in", "or", "order", "range"] as const) q[name].mockReturnValue(q);
    return q;
  };
  const query = chain(() => ({ data: existing, error: null as DbError }));
  if (facetReadError) query.or.mockReturnValue(chain(() => ({ data: null, error: facetReadError })));
  const writes: { table: string; rows: unknown }[] = [];
  const from = vi.fn((table: string) => ({
    select: vi.fn(() => query),
    upsert: (rows: unknown, options?: unknown) => { writes.push({ table, rows }); return upsert(rows, options); },
  }));
  return { client: { from } as unknown as SupabaseClient, from, upsert, writes,
    facetWrites: () => writes.filter((w) => w.table === "food_facets") };
}

export const allYes = (questions: Record<string, unknown>, noul = 0.9) =>
  Object.fromEntries(Object.keys(questions).map((key) => [key, { type: "noul", noul }]));
export const catalogFood = (id: number, overrides: Record<string, unknown> = {}) => ({
  identity: { kind: "catalog_revision" as const, id }, name: `Food ${id}`, brand: "Plain brand",
  category: "prepared food", serving: "ready to eat", ingredientsText: "rice, water", ...overrides,
});
export const catalogRow = (id: number, ingredientsText = "rice, water") => ({
  id, description: `Food ${id}`, brand: null, category: "meal", prep_state: null,
  catalog_ingredients: [{ seq: 1, name: "rice", raw_text: ingredientsText }], catalog_portions: [],
});
export const facetRow = (overrides: Record<string, unknown> = {}) => ({
  food_key: "catalog_revision:1", input_hash: HASH_A, facet: "human_food",
  rubric_version: 1, p: 0.9, judged_at: JUDGED_AT, ...overrides,
});
export const jsonPost = (url: string, body?: unknown): Request => new Request(url, body === undefined
  ? { method: "POST" }
  : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
