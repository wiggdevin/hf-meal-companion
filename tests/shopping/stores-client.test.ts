// @vitest-environment jsdom
/** Saved-stores client against the real routes on an in-memory table (Phase 20 2a, spec D3). */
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
import {
  importStores, loadStores, onStoresChange, patchStore, removeStore, saveStore, StoreRequestFailed, type StoresChange,
} from "@/lib/shopping/stores-client";
import { errOf, stubJson } from "./_s3_ui";

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
function routeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const req = new Request(new URL(String(input), "https://app.test"), init);
  const route: Record<string, (r: Request) => Promise<Response>> = new URL(req.url).pathname.endsWith("/import")
    ? { POST: imports.POST } : { GET: stores.GET, PUT: stores.PUT, PATCH: stores.PATCH, DELETE: stores.DELETE };
  return route[req.method](req);
}
const device = (u: string) => { unbindAccount(); server.user = u; return bindAccount(u); };
beforeEach(() => { server.fake = makeStoresFake(); resetRateLimits(); vi.stubGlobal("fetch", vi.fn(routeFetch)); });
afterEach(() => { vi.unstubAllGlobals(); unbindAccount(); });

describe("stores-client", () => {
  it("syncs clients, isolates accounts, enforces 12-cap/stale rev, drops bad rows, and emits events", async () => {
    const first = device(A);
    await saveStore(first, { placeId: "osm:2", name: "Zed Market", lat: 40.1, lon: -73.9 });
    await saveStore(first, { placeId: "osm:1", name: "Alpha Grocer" });
    const seen = await loadStores(first); const there = await loadStores(device(A));
    expect([seen?.map((r) => r.name), there]).toEqual([["Alpha Grocer", "Zed Market"], seen]);
    expect(there?.[1]).toMatchObject({ placeId: "osm:2", lat: 40.1, lon: -73.9, aisleOrder: null, rev: 1 });
    const b = device(B); expect(await loadStores(b)).toEqual([]);
    await expect(patchStore(b, { op: "set_order", placeId: "osm:1", order: ["frozen"], rev: 1 })).rejects.toMatchObject({ status: 404 });
    await removeStore(b, "osm:1"); expect((await loadStores(device(A)))?.map((r) => r.name)).toEqual(["Alpha Grocer", "Zed Market"]);
    const h = device(A); const saved = await patchStore(h, { op: "set_order", placeId: "osm:1", order: ["frozen", "produce"], rev: 1 });
    await expect(patchStore(h, { op: "set_order", placeId: "osm:1", order: ["pantry"], rev: saved.rev - 1 }))
      .rejects.toMatchObject({ status: 409, code: "stale_store" });
    for (let i = 3; i <= 12; i++) await saveStore(h, { placeId: `s${i}`, name: `Store ${i}` });
    const over = await errOf(saveStore(h, { placeId: "s13", name: "Store 13" }));
    expect([over instanceof StoreRequestFailed, over]).toEqual([true, expect.objectContaining({
      status: 409, code: "store_limit", message: "You can save up to 12 stores. Remove one to add another.",
    })]);
    await removeStore(h, "s3"); await saveStore(h, { placeId: "s13", name: "Store 13" });
    expect(await loadStores(h)).toHaveLength(12);
    const events: [StoresChange, number][] = []; const off = onStoresChange((c, e) => events.push([c, e]));
    server.fake = makeStoresFake(); const ev = device(A);
    const s1 = await saveStore(ev, { placeId: "s1", name: "One" }); await removeStore(ev, "s1"); off();
    await saveStore(ev, { placeId: "s2", name: "Two" });
    expect(events).toEqual([[{ kind: "put", store: s1 }, ev.epoch], [{ kind: "remove", placeId: "s1" }, ev.epoch]]);
    const good = { placeId: "a", name: "A", lat: null, lon: null, aisleOrder: null, suggestedOrder: null, suggestedAt: null, rev: 1 };
    stubJson(200, { stores: [good, { ...good, placeId: "b", rev: "1" }, { ...good, placeId: "c", aisleOrder: ["deli"] }, null] });
    expect((await loadStores(device(A)))?.map((r) => [r.placeId, r.aisleOrder])).toEqual([["a", null], ["c", null]]);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline"))); expect(await loadStores(device(A))).toBeNull();
    stubJson(500, { error: "x" }); expect(await loadStores(device(A))).toBeNull();
  });
  it("imports legacy picks, clamps names, drops long ids, and returns null on cap/202/503/offline", async () => {
    const h = device(A); await saveStore(h, { placeId: "kept", name: "Kept" });
    const list = await importStores(h, [{ id: "old:1", name: "Old One" }, { id: "x".repeat(201), name: "Long id" },
      { id: null, name: "Bare name" }, { id: "old:2", name: "n".repeat(300) }]);
    expect([list?.map((r) => r.placeId).sort(), list?.find((r) => r.placeId === "old:2")?.name.length])
      .toEqual([["kept", "old:1", "old:2"], 120]);
    for (let i = 1; i <= 8; i++) await saveStore(h, { placeId: `s${i}`, name: `S${i}` });
    expect(await importStores(h, [{ id: "x1", name: "X1" }, { id: "x2", name: "X2" }])).toBeNull();
    expect([(await loadStores(h))?.some((r) => r.placeId === "x1"), (await loadStores(h))?.length]).toEqual([true, 12]);
    stubJson(202, { stores: [] }); expect(await importStores(device(A), [{ id: "a", name: "A" }])).toBeNull();
    stubJson(503, { error: "shopping_unavailable" }); expect(await importStores(device(A), [{ id: "a", name: "A" }])).toBeNull();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    expect(await importStores(device(A), [{ id: "a", name: "A" }])).toBeNull();
  });
});
