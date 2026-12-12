// @vitest-environment jsdom
/**
 * Phase 20 2a (spec D3): the phone's saved-stores client against the real routes on an in-memory
 * table. The account holds the stores, so a second fresh device for the same account reads exactly
 * what the first saved; the table keeps the 12-store cap; another account sees none of it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { makeStoresFake } from "@/tests/helpers/user-stores-fake";

const server = vi.hoisted(() => ({ user: "", fake: null as unknown as { client: unknown } }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => server.fake.client }));
vi.mock("@/lib/server/recipe-access", () => ({
  requireRecipeUser: async () => ({ client: server.fake.client, userId: server.user }),
}));

import * as stores from "@/app/api/shopping/stores/route";
import * as imports from "@/app/api/shopping/stores/import/route";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { importStores, loadStores, onStoresChange, patchStore, removeStore, saveStore, StoreRequestFailed,
  type StoresChange } from "@/lib/shopping/stores-client";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

/** Sends each fetch to the route handler, as the account's cookie would. */
function routeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = new Request(new URL(String(input), "https://app.test"), init);
  const path = new URL(request.url).pathname;
  const route: Record<string, (req: Request) => Promise<Response>> = path.endsWith("/import")
    ? { POST: imports.POST } : { GET: stores.GET, PUT: stores.PUT, PATCH: stores.PATCH, DELETE: stores.DELETE };
  return route[request.method](request);
}

/** A fresh device: nothing cached, the account bound anew. */
function device(userId: string) {
  unbindAccount();
  server.user = userId;
  return bindAccount(userId);
}

beforeEach(() => {
  server.fake = makeStoresFake();
  resetRateLimits();
  vi.stubGlobal("fetch", vi.fn(routeFetch));
});
afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); });

describe("saved stores on the account", () => {
  it("two fresh clients for one account read the same stores", async () => {
    const first = device(A);
    await saveStore(first, { placeId: "osm:2", name: "Zed Market", lat: 40.1, lon: -73.9 });
    await saveStore(first, { placeId: "osm:1", name: "Alpha Grocer" });
    const seenHere = await loadStores(first);
    const second = device(A);
    const seenThere = await loadStores(second);
    expect(seenHere?.map((row) => row.name)).toEqual(["Alpha Grocer", "Zed Market"]);
    expect(seenThere).toEqual(seenHere);
    expect(seenThere?.[1]).toMatchObject({ placeId: "osm:2", lat: 40.1, lon: -73.9, aisleOrder: null, rev: 1 });
  });

  it("holds 12 stores and answers the 13th with the limit and its copy", async () => {
    const h = device(A);
    for (let i = 1; i <= 12; i++) await saveStore(h, { placeId: `s${i}`, name: `Store ${i}` });
    const over = await saveStore(h, { placeId: "s13", name: "Store 13" }).catch((cause: unknown) => cause);
    expect(over).toBeInstanceOf(StoreRequestFailed);
    expect(over).toMatchObject({ status: 409, code: "store_limit",
      message: "You can save up to 12 stores. Remove one to add another." });
    expect(await loadStores(h)).toHaveLength(12);
    await removeStore(h, "s1");
    await saveStore(h, { placeId: "s13", name: "Store 13" });
    expect(await loadStores(h)).toHaveLength(12);
  });

  it("never reads, edits or removes another account's store", async () => {
    await saveStore(device(A), { placeId: "shared", name: "A's store" });
    const b = device(B);
    expect(await loadStores(b)).toEqual([]);
    await expect(patchStore(b, { op: "set_order", placeId: "shared", order: ["frozen"], rev: 1 }))
      .rejects.toMatchObject({ status: 404 });
    await removeStore(b, "shared");
    expect((await loadStores(device(A)))?.map((row) => row.name)).toEqual(["A's store"]);
  });

  it("turns a stale revision into a StoreRequestFailed the sheet can read", async () => {
    const h = device(A);
    const saved = await saveStore(h, { placeId: "s1", name: "One" });
    await patchStore(h, { op: "set_order", placeId: "s1", order: ["frozen", "produce"], rev: saved.rev });
    await expect(patchStore(h, { op: "set_order", placeId: "s1", order: ["pantry"], rev: saved.rev }))
      .rejects.toMatchObject({ status: 409, code: "stale_store" });
  });

  it("answers null, not a list, when the stores cannot be read", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect(await loadStores(device(A))).toBeNull();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "x" }), { status: 500 })));
    expect(await loadStores(device(A))).toBeNull();
  });

  it("drops a malformed row and keeps the good ones", async () => {
    const good = { placeId: "a", name: "A", lat: null, lon: null, aisleOrder: null, suggestedOrder: null,
      suggestedAt: null, rev: 1 };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ stores: [
      good, { ...good, placeId: "b", rev: "1" }, { ...good, placeId: "c", aisleOrder: ["deli"] }, null] }))));
    const rows = await loadStores(device(A));
    // A bad order is read as no order, never as a half-known one.
    expect(rows?.map((row) => [row.placeId, row.aisleOrder])).toEqual([["a", null], ["c", null]]);
  });

  it("tells listeners what a write changed, under the epoch that made it", async () => {
    const h = device(A);
    const seen: [StoresChange, number][] = [];
    const off = onStoresChange((change, epoch) => seen.push([change, epoch]));
    const saved = await saveStore(h, { placeId: "s1", name: "One" });
    await removeStore(h, "s1");
    off();
    await saveStore(h, { placeId: "s2", name: "Two" });
    expect(seen).toEqual([[{ kind: "put", store: saved }, h.epoch], [{ kind: "remove", placeId: "s1" }, h.epoch]]);
  });
});

describe("importing the picks an earlier build kept in the browser", () => {
  it("sends them up, cuts a long name, drops an id that is too long and answers the whole list", async () => {
    const h = device(A);
    await saveStore(h, { placeId: "kept", name: "Kept" });
    const list = await importStores(h, [{ id: "old:1", name: "Old One" }, { id: "x".repeat(201), name: "Long id" },
      { id: null, name: "Bare name" }, { id: "old:2", name: "n".repeat(300) }]);
    expect(list?.map((row) => row.placeId).sort()).toEqual(["kept", "old:1", "old:2"]);
    expect(list?.find((row) => row.placeId === "old:2")?.name).toHaveLength(120);
  });

  it("answers null on a failure, so the caller keeps the browser copy", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "shopping_unavailable" }),
      { status: 503 })));
    expect(await importStores(device(A), [{ id: "a", name: "A" }])).toBeNull();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect(await importStores(device(A), [{ id: "a", name: "A" }])).toBeNull();
  });

  it("answers null unless the server said exactly 200, so no other 2xx clears the browser copy", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ stores: [] }), { status: 202 })));
    expect(await importStores(device(A), [{ id: "a", name: "A" }])).toBeNull();
  });

  it("answers null on the cap's 409, after the picks that fit were saved, so a later try can finish", async () => {
    const h = device(A);
    for (let i = 1; i <= 11; i++) await saveStore(h, { placeId: `s${i}`, name: `S${i}` });
    expect(await importStores(h, [{ id: "x1", name: "X1" }, { id: "x2", name: "X2" }])).toBeNull();
    expect((await loadStores(h))?.map((row) => row.placeId)).toContain("x1");
    expect(await loadStores(h)).toHaveLength(12);
  });
});
