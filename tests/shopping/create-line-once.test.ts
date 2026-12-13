/**
 * JG-004 (review 7): the line create says whether this request made the line. Only such a line may be
 * taken back by a failed add; one the same request id made before is answered, not created.
 */
import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const PERIOD = "00000000-0000-4000-8000-0000000000f1";
const REQUEST = "00000000-0000-4000-8000-0000000000c1";
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], hideOnce: false }));

/** `shopping_lines` with its unique request id, and a period that exists. `hideOnce`: the first
 *  look-up misses the row another request is just writing. */
const client = { from: (table: string) => {
  const chain: Row = {};
  let insert: Row | null = null;
  const where: Row = {};
  chain.select = () => chain;
  chain.is = () => chain;
  chain.eq = (column: string, value: unknown) => { where[column] = value; return chain; };
  chain.insert = (row: Row) => { insert = row; return chain; };
  chain.single = async () => {
    if (db.rows.some((row) => row.request_id === insert?.request_id)) return { data: null, error: { code: "23505" } };
    const row = { id: "00000000-0000-4000-8000-0000000000e1", rev: 1, ...insert };
    db.rows.push(row);
    return { data: row, error: null };
  };
  chain.maybeSingle = async () => {
    if (table === "shopping_periods") return { data: { id: PERIOD }, error: null };
    if (db.hideOnce) { db.hideOnce = false; return { data: null, error: null }; }
    return { data: db.rows.find((row) => row.request_id === where.request_id) ?? null, error: null };
  };
  return chain;
} } as unknown as SupabaseClient;

vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({ markShoppingItems: async (_c: unknown, _u: unknown, rows: unknown[]) => rows }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: async () => ({ client, userId: "user-a" }) }));

import { POST } from "@/app/api/shopping/periods/[id]/lines/route";

const add = async (name = "eggs") => {
  const response = await POST(new Request("https://app.test/x", { method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ requestId: REQUEST, line: { origin: "manual", name, identity: null, category: "manual",
      needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
      purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null } }) }),
  { params: Promise.resolve({ id: PERIOD }) });
  return { status: response.status, body: await response.json() as { created?: boolean; line?: { id: string } } };
};
beforeEach(() => { db.rows = []; db.hideOnce = false; });

it("says created for the request that made the line, and not for its replay", async () => {
  expect(await add()).toMatchObject({ status: 201, body: { created: true } });
  expect(await add()).toMatchObject({ status: 201, body: { created: false, line: { id: String(db.rows[0].id) } } });
  expect(db.rows).toHaveLength(1);
});

it("says not created when the same request won the race from elsewhere", async () => {
  await add();
  db.hideOnce = true;
  expect(await add()).toMatchObject({ status: 201, body: { created: false } });
});

it("refuses the same request id with another item", async () => {
  await add();
  expect((await add("milk")).status).toBe(409);
});
