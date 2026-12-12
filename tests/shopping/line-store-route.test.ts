/**
 * Phase 20 2a, S8 (spec D5): the line PATCH takes `storePlaceId` only when it is one of the
 * caller's own saved stores, or null. The check is a read under the caller's session; the composite
 * foreign key on `shopping_lines` is the backstop (a 23503 is a 422, never a 503).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { getPeriod, patchLine } from "@/lib/shopping/repository";
import { makeStoresFake } from "@/tests/helpers/user-stores-fake";
import type { SupabaseClient } from "@supabase/supabase-js";

const PERIOD = "00000000-0000-4000-8000-0000000000f1";
const LINE = "00000000-0000-4000-8000-0000000000e1";
const mocks = vi.hoisted(() => ({
  user: "user-a",
  fake: null as unknown as ReturnType<typeof import("@/tests/helpers/user-stores-fake").makeStoresFake>,
  updates: [] as Record<string, unknown>[],
}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({ markShoppingItems: async (_c: unknown, _u: unknown, rows: unknown[]) => rows }));
vi.mock("@/lib/server/recipe-access", () => ({
  requireRecipeUser: async () => ({ client: composite(), userId: mocks.user }),
}));

/** `user_stores` is the in-memory table; the period and line tables answer just what patchLine reads. */
function composite(): SupabaseClient {
  return { from: (table: string) => {
    if (table === "user_stores") return mocks.fake.client.from(table);
    const chain: Record<string, unknown> = {};
    let updating: Record<string, unknown> | null = null;
    for (const method of ["select", "eq", "is"]) chain[method] = () => chain;
    chain.update = (value: Record<string, unknown>) => { updating = value; mocks.updates.push(value); return chain; };
    chain.maybeSingle = async () => table === "shopping_periods" ? { data: { id: PERIOD }, error: null }
      : { data: { id: LINE, period_id: PERIOD, origin: "manual", name: "Milk", identity: null, category: "manual",
        need_grams: null, confirmed_stock_grams: null, buy_grams: null, package_grams: null,
        purchase_conversion_status: "unknown", sources: [], pinned: false, checked: false, note: null,
        rev: 2, ...(updating?.store_place_id ? { store_place_id: updating.store_place_id } : {}) }, error: null };
    return chain;
  } } as unknown as SupabaseClient;
}

import { PATCH } from "@/app/api/shopping/periods/[id]/lines/[lineId]/route";

const send = (patch: object) => PATCH(new Request("https://app.test/x", { method: "PATCH",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ expectedRevision: 1, requestId: "00000000-0000-4000-8000-0000000000c1", patch }) }),
{ params: Promise.resolve({ id: PERIOD, lineId: LINE }) });

beforeEach(() => {
  mocks.user = "user-a"; mocks.updates = [];
  mocks.fake = makeStoresFake([{ user_id: "user-a", place_id: "osm:node/1", name: "Alder" },
    { user_id: "user-b", place_id: "osm:node/2", name: "Birch" }]);
});

describe("PATCH a line's store", () => {
  it("accepts one of the account's saved stores and stores its id", async () => {
    const res = await send({ storePlaceId: "osm:node/1" });
    expect(res.status).toBe(200);
    expect(mocks.updates[0]).toMatchObject({ store_place_id: "osm:node/1" });
    expect((await res.json()).line.storePlaceId).toBe("osm:node/1");
  });

  it("accepts null, which clears the store, without reading the stores", async () => {
    const res = await send({ storePlaceId: null });
    expect(res.status).toBe(200);
    expect(mocks.updates[0]).toMatchObject({ store_place_id: null });
  });

  it("rejects a store that is not saved at all", async () => {
    const res = await send({ storePlaceId: "osm:node/404" });
    expect(res.status).toBe(422);
    expect(JSON.stringify(await res.json())).toContain("unknown_store");
    expect(mocks.updates).toHaveLength(0);
  });

  it("rejects another account's saved store", async () => {
    const res = await send({ storePlaceId: "osm:node/2" });
    expect(res.status).toBe(422);
    expect(mocks.updates).toHaveLength(0);
  });

  it("rejects an empty or oversized id before any read", async () => {
    expect((await send({ storePlaceId: "" })).status).toBe(400);
    expect((await send({ storePlaceId: "x".repeat(201) })).status).toBe(400);
    expect(mocks.updates).toHaveLength(0);
  });

  it("leaves the store alone when the patch does not name it", async () => {
    await send({ note: "ripe" });
    expect(mocks.updates[0]).not.toHaveProperty("store_place_id");
  });
});

describe("the foreign key backstop", () => {
  it("is a 422 when the key refuses the store, not a 503", async () => {
    const refusing = { from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "eq", "is", "update"]) chain[method] = () => chain;
      chain.maybeSingle = async () => table === "shopping_periods" ? { data: { id: PERIOD }, error: null }
        : { data: null, error: { code: "23503", message: "violates foreign key constraint" } };
      return chain;
    } } as unknown as SupabaseClient;
    const failure = await patchLine(refusing, "user-a", PERIOD, LINE, 1, "req-1", { storePlaceId: "gone" })
      .catch((cause: unknown) => cause);
    expect(failure).toBeInstanceOf(HttpError);
    expect(failure).toMatchObject({ status: 422, code: "unknown_store" });
  });
});

describe("a list read", () => {
  it("carries each line's saved store, and none for a line without one", async () => {
    const lineRow = (id: string, name: string, store: string | null) => ({ id, period_id: PERIOD, user_id: "user-a",
      origin: "manual", name, identity: null, category: "manual", need_grams: null, confirmed_stock_grams: null,
      buy_grams: null, package_grams: null, purchase_conversion_status: "unknown", sources: [], pinned: false,
      checked: false, note: null, rev: 1, store_place_id: store });
    const rows: Record<string, unknown[]> = {
      shopping_lines: [lineRow("a", "Apples", "osm:node/1"), lineRow("b", "Bread", null)],
      shopping_purchase_windows: [],
    };
    const reading = { from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "eq", "is", "gt", "order", "limit"]) chain[method] = () => chain;
      chain.maybeSingle = async () => ({ data: { id: PERIOD, user_id: "user-a", start_date: "2026-12-01",
        end_date: "2026-12-07", timezone: "UTC", people: 1, meal_coverage: [], mode: "simple", effort: "none",
        variety: "balanced", lock_mode: "none", plan_revision: 1, rev: 1 }, error: null });
      chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows[table] ?? [],
        count: (rows[table] ?? []).length, error: null }).then(resolve);
      return chain;
    } } as unknown as SupabaseClient;
    const { lines } = await getPeriod(reading, "user-a", PERIOD);
    expect(lines.map((row) => [row.name, row.storePlaceId])).toEqual([["Apples", "osm:node/1"], ["Bread", undefined]]);
  });
});
