/**
 * Phase 20 2a, spec D2/D3: `/api/shopping/stores` and `/stores/import` on an in-memory table that
 * keeps the migration's rules (key, 12-store cap, rev bump). The same rules on a real database are
 * in tests/migrations/shopping-user-stores-db.test.ts and tests/tenancy/admin-stores.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { makeStoresFake } from "@/tests/helpers/user-stores-fake";

const mocks = vi.hoisted(() => ({
  user: "user-a", pilot: true,
  fake: null as unknown as ReturnType<typeof import("@/tests/helpers/user-stores-fake").makeStoresFake>,
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => mocks.fake.client }));
vi.mock("@/lib/server/recipe-access", () => ({
  requireRecipeUser: async () => {
    if (!mocks.pilot) throw new HttpError(404, "recipe_pilot_unavailable", "Not available.");
    return { client: mocks.fake.client, userId: mocks.user };
  },
}));

import { DELETE, GET, PATCH, PUT } from "@/app/api/shopping/stores/route";
import { POST as IMPORT } from "@/app/api/shopping/stores/import/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

const call = (method: string, body?: unknown) => new Request("https://app.test/api/shopping/stores", {
  method, headers: { "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const put = (placeId: string, name = `Store ${placeId}`, extra: object = {}) =>
  PUT(call("PUT", { placeId, name, ...extra }));
const patch = (body: object) => PATCH(call("PATCH", body));
const listed = async () => (await (await GET(call("GET"))).json()).stores as
  { placeId: string; name: string; aisleOrder: string[] | null; suggestedOrder: string[] | null;
    suggestedAt: string | null; rev: number }[];

beforeEach(() => {
  mocks.user = "user-a"; mocks.pilot = true; mocks.fake = makeStoresFake(); resetRateLimits();
});

describe("saved stores", () => {
  it("saves, renames and lists stores by name, and two fresh reads see the same account stores", async () => {
    expect((await put("osm:2", "Zed Market", { lat: 40.1, lon: -73.9 })).status).toBe(200);
    expect((await put("osm:1", "Alpha Grocer")).status).toBe(200);
    const first = await listed();
    const second = await listed();
    expect(first.map((s) => s.name)).toEqual(["Alpha Grocer", "Zed Market"]);
    expect(second).toEqual(first);
    expect((await put("osm:2", "Zed Food Hall")).status).toBe(200);
    expect((await listed()).map((s) => s.name)).toEqual(["Alpha Grocer", "Zed Food Hall"]);
  });

  it("holds at most 12 per account: the 13th is 409 store_limit, a rename at 12 still works", async () => {
    for (let i = 1; i <= 12; i++) expect((await put(`s${i}`)).status).toBe(200);
    const over = await put("s13");
    expect(over.status).toBe(409);
    expect(await over.json()).toMatchObject({ error: "store_limit" });
    expect((await put("s12", "Renamed")).status).toBe(200);
    expect(await listed()).toHaveLength(12);
    mocks.user = "user-b";
    expect((await put("s13")).status).toBe(200);
  });

  it("never shows, changes or removes another account's store", async () => {
    mocks.user = "user-b";
    await put("shared-id", "B's store");
    await patch({ op: "set_order", placeId: "shared-id", order: ["frozen", "produce"], rev: 1 });
    mocks.user = "user-a";
    expect(await listed()).toEqual([]);
    expect((await patch({ op: "suggest", placeId: "shared-id", order: ["frozen", "produce"] })).status).toBe(404);
    expect((await patch({ op: "set_order", placeId: "shared-id", order: ["frozen"], rev: 2 })).status).toBe(404);
    expect((await DELETE(call("DELETE", { placeId: "shared-id" }))).status).toBe(200);
    mocks.user = "user-b";
    const [mine] = await listed();
    expect(mine).toMatchObject({ name: "B's store", aisleOrder: ["frozen", "produce"] });
  });

  it("refuses a malformed body and an unknown field", async () => {
    expect((await PUT(call("PUT", { placeId: "", name: "x" }))).status).toBe(400);
    expect((await PUT(call("PUT", { placeId: "a", name: "x", lat: 1 }))).status).toBe(400);
    expect((await PUT(call("PUT", { placeId: "a", name: "x", extra: true }))).status).toBe(400);
    expect((await PUT(call("PUT", { placeId: "a", name: "x".repeat(121) }))).status).toBe(400);
    expect((await PUT(call("PUT", { placeId: "a".repeat(201), name: "x" }))).status).toBe(400);
    expect((await DELETE(call("DELETE", {}))).status).toBe(400);
    expect(await listed()).toEqual([]);
  });

  it("removes a store and answers 200 again for one that is already gone", async () => {
    await put("s1");
    expect((await DELETE(call("DELETE", { placeId: "s1" }))).status).toBe(200);
    expect((await DELETE(call("DELETE", { placeId: "s1" }))).status).toBe(200);
    expect(await listed()).toEqual([]);
  });

  it("answers 404 recipe_pilot_unavailable on every route without Shopping access", async () => {
    mocks.pilot = false;
    for (const res of [await GET(call("GET")), await put("s1"), await patch({}),
      await DELETE(call("DELETE", { placeId: "s1" })), await IMPORT(call("POST", { stores: [] }))]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ error: "recipe_pilot_unavailable" });
    }
  });
});

describe("walk order edits", () => {
  it("accepts an order of distinct known sections only", async () => {
    await put("s1");
    for (const order of [["produce", "produce"], ["deli"], [], ["produce", 3]]) {
      expect((await patch({ op: "suggest", placeId: "s1", order })).status).toBe(400);
      expect((await patch({ op: "set_order", placeId: "s1", order, rev: 1 })).status).toBe(400);
    }
    expect((await patch({ op: "set_order", placeId: "s1", order: ["frozen", "produce"], rev: 1 })).status).toBe(200);
  });

  it("set_order writes only the order, bumps rev, and answers 409 on a stale rev", async () => {
    await put("s1");
    const ok = await patch({ op: "set_order", placeId: "s1", order: ["dairy_eggs", "produce"], rev: 1 });
    expect((await ok.json()).store).toMatchObject({ aisleOrder: ["dairy_eggs", "produce"], rev: 2,
      suggestedOrder: null });
    const stale = await patch({ op: "set_order", placeId: "s1", order: ["produce"], rev: 1 });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: "stale_store" });
    expect((await listed())[0].aisleOrder).toEqual(["dairy_eggs", "produce"]);
    const reset = await patch({ op: "set_order", placeId: "s1", order: null, rev: 2 });
    expect((await reset.json()).store.aisleOrder).toBeNull();
  });

  it("suggest sets only the suggestion and its time", async () => {
    await put("s1");
    await patch({ op: "set_order", placeId: "s1", order: ["produce", "frozen"], rev: 1 });
    const res = await patch({ op: "suggest", placeId: "s1", order: ["frozen", "produce", "pantry"] });
    const { store } = await res.json();
    expect(store).toMatchObject({ aisleOrder: ["produce", "frozen"], suggestedOrder: ["frozen", "produce", "pantry"] });
    expect(typeof store.suggestedAt).toBe("string");
  });

  it("accept and dismiss act only on the suggestion the person was shown", async () => {
    await put("s1");
    await patch({ op: "suggest", placeId: "s1", order: ["frozen", "produce", "pantry"] });
    const [shown] = await listed();
    const stale = new Date(Date.parse(shown.suggestedAt!) - 1000).toISOString();
    for (const op of ["accept_suggestion", "dismiss_suggestion"]) {
      const res = await patch({ op, placeId: "s1", suggestedAt: stale });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ error: "stale_suggestion" });
    }
    expect((await listed())[0]).toMatchObject({ aisleOrder: null, suggestedOrder: ["frozen", "produce", "pantry"] });

    const dismissed = await patch({ op: "dismiss_suggestion", placeId: "s1", suggestedAt: shown.suggestedAt });
    expect((await dismissed.json()).store).toMatchObject({ aisleOrder: null, suggestedOrder: null, suggestedAt: null });

    await patch({ op: "suggest", placeId: "s1", order: ["pantry", "produce"] });
    const [fresh] = await listed();
    const accepted = await patch({ op: "accept_suggestion", placeId: "s1", suggestedAt: fresh.suggestedAt });
    expect((await accepted.json()).store).toMatchObject({ aisleOrder: ["pantry", "produce"], suggestedOrder: null });
    // The same accept again is stale: nothing is left to accept.
    expect((await patch({ op: "accept_suggestion", placeId: "s1", suggestedAt: fresh.suggestedAt })).status).toBe(409);
  });
});

describe("import", () => {
  const post = (stores: object[]) => IMPORT(call("POST", { stores }));

  it("inserts only, drops a pick with no id, and keeps what is already saved", async () => {
    await put("a", "Saved name", { lat: 1, lon: 2 });
    const res = await post([{ id: "a", name: "Browser name" }, { id: null, name: "Legacy pick" },
      { id: "b", name: "Browser two" }, { id: "b", name: "Browser dup" }]);
    expect(res.status).toBe(200);
    const { stores } = await res.json();
    expect(stores.map((s: { placeId: string; name: string }) => [s.placeId, s.name]))
      .toEqual([["b", "Browser two"], ["a", "Saved name"]]);
  });

  it("stops quietly at the cap so the phone can still clear its copy", async () => {
    for (let i = 1; i <= 11; i++) await put(`s${i}`);
    const res = await post([{ id: "x1", name: "X1" }, { id: "x2", name: "X2" }]);
    expect(res.status).toBe(200);
    expect(await listed()).toHaveLength(12);
  });

  it("refuses more than 20 picks and a body with other fields", async () => {
    expect((await post(Array.from({ length: 21 }, (_, i) => ({ id: `s${i}`, name: "n" })))).status).toBe(400);
    expect((await post([{ id: "a", name: "n", lat: 1 }])).status).toBe(400);
  });
});
