/** Saved stores routes and line `storePlaceId` PATCH checks against the in-memory `user_stores` fake. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { createLine, getPeriod, patchLine, type LineDraft } from "@/lib/shopping/repository";
import { lineDraft } from "@/lib/shopping/validation";
import { makeStoresFake } from "@/tests/helpers/user-stores-fake";
import { jsonReq, lineRow, PERIOD_ID, periodRow, recordingDb, uuid } from "./_s3_routes";

const LINE_ID = uuid("e1");
const mocks = vi.hoisted(() => ({
  user: "user-a", pilot: true, composite: false, updates: [] as Record<string, unknown>[],
  fake: null as unknown as ReturnType<typeof import("@/tests/helpers/user-stores-fake").makeStoresFake>,
}));
vi.mock("@/lib/server/list-people", () => ({ listRole: async () => ({ host: null, sharedSince: null }) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => mocks.fake.client }));
vi.mock("@/lib/server/shopping-rule-marks", () => ({ markShoppingItems: async (_c: unknown, _u: unknown, r: unknown[]) => r }));
vi.mock("@/lib/server/recipe-access", () => ({
  requireRecipeUser: async () => {
    if (!mocks.pilot) throw new HttpError(404, "recipe_pilot_unavailable", "Not available.");
    return { client: mocks.composite ? compositeClient() : mocks.fake.client, userId: mocks.user };
  },
}));
function compositeClient(): SupabaseClient {
  return { from: (table: string) => {
    if (table === "user_stores") return mocks.fake.client.from(table);
    const c: Record<string, unknown> = {}; let upd: Record<string, unknown> | null = null;
    for (const m of ["select", "eq", "is"]) c[m] = () => c;
    c.update = (v: Record<string, unknown>) => { upd = v; mocks.updates.push(v); return c; };
    c.maybeSingle = async () => table === "shopping_periods" ? { data: { id: PERIOD_ID }, error: null }
      : { data: lineRow(LINE_ID, "Milk", null,
        { rev: 2, ...(upd?.store_place_id ? { store_place_id: upd.store_place_id } : {}) }), error: null };
    return c;
  } } as unknown as SupabaseClient;
}
import { DELETE, GET, PATCH, PUT } from "@/app/api/shopping/stores/route";
import { POST as IMPORT } from "@/app/api/shopping/stores/import/route";
import { PATCH as PATCH_LINE } from "@/app/api/shopping/periods/[id]/lines/[lineId]/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

type StoreRow = {
  placeId: string; name: string; aisleOrder: string[] | null;
  suggestedOrder: string[] | null; suggestedAt: string | null; rev: number;
};
const req = (m: string, body?: unknown) => jsonReq(body, m, "https://app.test/api/shopping/stores");
const put = (placeId: string, name = `Store ${placeId}`, extra: object = {}) => PUT(req("PUT", { placeId, name, ...extra }));
const patch = (body: object) => PATCH(req("PATCH", body));
const del = (placeId: string) => DELETE(req("DELETE", { placeId }));
const imp = (stores: object[]) => IMPORT(req("POST", { stores }));
const st = async (p: Promise<Response>) => (await p).status;
const js = async (p: Promise<Response>) => (await p).json();
const sendLine = (p: object) => PATCH_LINE(jsonReq({ expectedRevision: 1, requestId: uuid("c1"), patch: p }, "PATCH"),
  { params: Promise.resolve({ id: PERIOD_ID, lineId: LINE_ID }) });
const listed = async () => (await js(GET(req("GET")))).stores as StoreRow[];

beforeEach(() => {
  mocks.user = "user-a"; mocks.pilot = true; mocks.composite = false; mocks.updates = [];
  mocks.fake = makeStoresFake(); resetRateLimits();
});

describe("saved stores, walk order, import, and line store PATCH", () => {
  it("CRUDs stores with 12-cap, isolation, validation, idempotent delete, and pilot gate", async () => {
    expect([await st(put("osm:2", "Zed Market", { lat: 40.1, lon: -73.9 })), await st(put("osm:1", "Alpha Grocer"))]).toEqual([200, 200]);
    const first = await listed();
    expect([first.map((s) => s.name), await listed()]).toEqual([["Alpha Grocer", "Zed Market"], first]);
    expect(await st(put("osm:2", "Zed Food Hall"))).toBe(200);
    expect((await listed()).map((s) => s.name)).toEqual(["Alpha Grocer", "Zed Food Hall"]);
    for (let i = 3; i <= 12; i++) expect(await st(put(`s${i}`))).toBe(200);
    const over = await put("s13");
    expect([over.status, await over.json()]).toEqual([409, expect.objectContaining({ error: "store_limit" })]);
    expect([await st(put("s12", "Renamed")), (await listed()).length]).toEqual([200, 12]);
    mocks.user = "user-b"; expect(await st(put("s13"))).toBe(200);
    await put("shared-id", "B's store");
    await patch({ op: "set_order", placeId: "shared-id", order: ["frozen", "produce"], rev: 1 });
    mocks.user = "user-a"; expect((await listed()).some((s) => s.placeId === "shared-id")).toBe(false);
    expect([await st(patch({ op: "suggest", placeId: "shared-id", order: ["frozen", "produce"] })),
      await st(patch({ op: "set_order", placeId: "shared-id", order: ["frozen"], rev: 2 })),
      await st(del("shared-id"))]).toEqual([404, 404, 200]);
    mocks.user = "user-b";
    expect((await listed()).find((s) => s.placeId === "shared-id")).toMatchObject({ name: "B's store", aisleOrder: ["frozen", "produce"] });
    mocks.fake = makeStoresFake(); mocks.user = "user-a";
    for (const bad of [{ placeId: "", name: "x" }, { placeId: "a", name: "x", lat: 1 }, { placeId: "a", name: "x", extra: true },
      { placeId: "a", name: "x".repeat(121) }, { placeId: "a".repeat(201), name: "x" }]) expect(await st(PUT(req("PUT", bad)))).toBe(400);
    expect([await st(DELETE(req("DELETE", {}))), await listed()]).toEqual([400, []]);
    await put("s1"); expect([await st(del("s1")), await st(del("s1")), await listed()]).toEqual([200, 200, []]);
    mocks.pilot = false;
    for (const p of [GET(req("GET")), put("s1"), patch({}), del("s1"), imp([])]) {
      const r = await p; expect([r.status, await r.json()]).toEqual([404, expect.objectContaining({ error: "recipe_pilot_unavailable" })]);
    }
  });
  it("validates orders, bumps rev past delete, and compares suggestion timestamps at full precision", async () => {
    await put("s1");
    for (const order of [["produce", "produce"], ["deli"], [], ["produce", 3]]) {
      expect([await st(patch({ op: "suggest", placeId: "s1", order })),
        await st(patch({ op: "set_order", placeId: "s1", order, rev: 1 }))]).toEqual([400, 400]);
    }
    expect((await js(patch({ op: "set_order", placeId: "s1", order: ["dairy_eggs", "produce"], rev: 1 }))).store)
      .toMatchObject({ aisleOrder: ["dairy_eggs", "produce"], rev: 2, suggestedOrder: null });
    const stale = await patch({ op: "set_order", placeId: "s1", order: ["produce"], rev: 1 });
    expect([stale.status, await stale.json()]).toEqual([409, expect.objectContaining({ error: "stale_store" })]);
    expect((await js(patch({ op: "set_order", placeId: "s1", order: null, rev: 2 }))).store.aisleOrder).toBeNull();
    const [before] = await listed(); await del("s1"); await put("s1"); const [again] = await listed();
    expect(again.rev).toBeGreaterThan(before.rev);
    expect(await st(patch({ op: "set_order", placeId: "s1", order: ["frozen"], rev: before.rev }))).toBe(409);
    const sug = (await js(patch({ op: "suggest", placeId: "s1", order: ["frozen", "produce", "pantry"] }))).store;
    expect(sug).toMatchObject({ aisleOrder: null, suggestedOrder: ["frozen", "produce", "pantry"] });
    const [first] = await listed(); await patch({ op: "suggest", placeId: "s1", order: ["pantry", "frozen", "produce"] });
    const [second] = await listed(); expect(second.suggestedAt).not.toBe(first.suggestedAt);
    const cut = new Date(Date.parse(second.suggestedAt!)).toISOString();
    expect([await st(patch({ op: "accept_suggestion", placeId: "s1", suggestedAt: first.suggestedAt })),
      await st(patch({ op: "dismiss_suggestion", placeId: "s1", suggestedAt: cut }))]).toEqual([409, 409]);
    const old = new Date(Date.parse(second.suggestedAt!) - 1000).toISOString();
    for (const op of ["accept_suggestion", "dismiss_suggestion"]) {
      const r = await patch({ op, placeId: "s1", suggestedAt: old });
      expect([r.status, await r.json()]).toEqual([409, expect.objectContaining({ error: "stale_suggestion" })]);
    }
    expect((await js(patch({ op: "dismiss_suggestion", placeId: "s1", suggestedAt: second.suggestedAt }))).store)
      .toMatchObject({ suggestedOrder: null, suggestedAt: null });
    await patch({ op: "suggest", placeId: "s1", order: ["pantry", "produce"] }); const [fresh] = await listed();
    expect((await js(patch({ op: "accept_suggestion", placeId: "s1", suggestedAt: fresh.suggestedAt }))).store)
      .toMatchObject({ aisleOrder: ["pantry", "produce"], suggestedOrder: null });
    expect(await st(patch({ op: "accept_suggestion", placeId: "s1", suggestedAt: fresh.suggestedAt }))).toBe(409);
  });
  it("handles import dedupe, cap partial-save, tombstones, isolation, and validation", async () => {
    await put("a", "Saved name", { lat: 1, lon: 2 });
    const r1 = await imp([{ id: "a", name: "Browser" }, { id: null, name: "Legacy" },
      { id: "b", name: "Browser two" }, { id: "b", name: "Dup" }]);
    expect([r1.status, (await r1.json()).stores.map((s: StoreRow) => [s.placeId, s.name])])
      .toEqual([200, [["b", "Browser two"], ["a", "Saved name"]]]);
    for (let i = 1; i <= 8; i++) await put(`s${i}`);
    const cap = await imp([{ id: "a", name: "Already" }, { id: "x1", name: "X1" }, { id: "x2", name: "X2" }, { id: "x3", name: "X3" }]);
    expect([cap.status, await cap.json()]).toEqual([409, expect.objectContaining({ error: "store_limit" })]);
    expect([(await listed()).length, (await listed()).some((s) => s.placeId === "x1")]).toEqual([12, true]);
    expect(await st(imp([{ id: "a", name: "Again" }, { id: null, name: "Legacy" }]))).toBe(200);
    await del("s7"); await del("s8");
    expect([await st(imp([{ id: "x1", name: "X1" }, { id: "x2", name: "X2" }, { id: "x3", name: "X3" }])), (await listed()).length])
      .toEqual([200, 11]);
    await del("b"); await imp([{ id: "b", name: "Old store" }, { id: "fresh", name: "Fresh" }]);
    expect([(await listed()).some((s) => s.placeId === "b"), (await listed()).some((s) => s.placeId === "fresh")]).toEqual([false, true]);
    await imp([{ id: "b", name: "Still gone" }]); expect((await listed()).some((s) => s.placeId === "b")).toBe(false);
    await put("b", "Saved again");
    expect(mocks.fake.tombstones.some((t: { place_id: string }) => t.place_id === "b")).toBe(false);
    await imp([{ id: "b", name: "Browser" }]);
    expect((await listed()).find((s) => s.placeId === "b")?.name).toBe("Saved again");
    mocks.fake = makeStoresFake(); mocks.user = "user-b"; await put("shared"); await del("shared"); mocks.user = "user-a";
    expect([await st(imp([{ id: "shared", name: "A's pick" }])), (await listed()).map((s) => s.placeId)]).toEqual([200, ["shared"]]);
    expect([await st(imp(Array.from({ length: 21 }, (_, i) => ({ id: `s${i}`, name: "n" })))),
      await st(imp([{ id: "a", name: "n", lat: 1 }]))]).toEqual([400, 400]);
  });
  it("validates line PATCH storePlaceId, maps FK 23503 to 422, and carries storePlaceId on list read", async () => {
    mocks.composite = true;
    mocks.fake = makeStoresFake([{ user_id: "user-a", place_id: "osm:node/1", name: "Alder" },
      { user_id: "user-b", place_id: "osm:node/2", name: "Birch" }]);
    const ok = await sendLine({ storePlaceId: "osm:node/1" });
    expect([ok.status, mocks.updates[0], (await ok.json()).line.storePlaceId])
      .toEqual([200, expect.objectContaining({ store_place_id: "osm:node/1" }), "osm:node/1"]);
    expect([await st(sendLine({ storePlaceId: null })), mocks.updates[1]])
      .toEqual([200, expect.objectContaining({ store_place_id: null })]);
    await sendLine({ note: "ripe" }); expect(mocks.updates[2]).not.toHaveProperty("store_place_id");
    mocks.updates = []; const gone = await sendLine({ storePlaceId: "osm:node/404" });
    expect([gone.status, JSON.stringify(await gone.json())]).toEqual([422, expect.stringContaining("unknown_store")]);
    expect([await st(sendLine({ storePlaceId: "osm:node/2" })), await st(sendLine({ storePlaceId: "" })),
      await st(sendLine({ storePlaceId: "x".repeat(201) })), mocks.updates.length]).toEqual([422, 400, 400, 0]);
    const refusing = { from: (t: string) => {
      const c: Record<string, unknown> = {}; for (const m of ["select", "eq", "is", "update"]) c[m] = () => c;
      c.maybeSingle = async () => t === "shopping_periods" ? { data: { id: PERIOD_ID }, error: null }
        : { data: null, error: { code: "23503", message: "violates foreign key constraint" } };
      return c;
    } } as unknown as SupabaseClient;
    await expect(patchLine(refusing, "user-a", PERIOD_ID, LINE_ID, 1, "req-1", { storePlaceId: "gone" }))
      .rejects.toMatchObject({ status: 422, code: "unknown_store" });
    const storeLine = (id: string, name: string, s: string | null) =>
      lineRow(id, name, null, { user_id: "user-a", store_place_id: s });
    const reading = recordingDb({
      shopping_periods: [periodRow({ id: PERIOD_ID, user_id: "user-a", start_date: "2026-12-01", end_date: "2026-12-07" })],
      shopping_lines: [storeLine("a", "Apples", "osm:node/1"), storeLine("b", "Bread", null)],
      shopping_purchase_windows: [],
    });
    expect((await getPeriod(reading, "user-a", PERIOD_ID)).lines.map((r) => [r.name, r.storePlaceId]))
      .toEqual([["Apples", "osm:node/1"], ["Bread", undefined]]);
  });
  it("takes a store on a new line, and answers unknown_store when it is not a saved one", async () => {
    const draft: LineDraft = { origin: "manual", name: "Oats", identity: null, category: "manual", needGrams: null, confirmedStockGrams: null,
      buyGrams: null, packageGrams: null, purchaseConversionStatus: "estimated", sources: [], pinned: false, checked: false, note: null };
    const ok = (storePlaceId: unknown) => lineDraft.safeParse({ ...draft, storePlaceId }).success;
    expect([ok("osm:node/1"), ok(null), ok(undefined), ok(""), ok("x".repeat(201)), ok(7)]).toEqual([true, true, true, false, false, false]);
    expect(lineDraft.parse({ ...draft, storePlaceId: "osm:node/1" }).storePlaceId).toBe("osm:node/1");
    let sent: Record<string, unknown> = {};
    const db = (code: string | null) => ({ from: (t: string) => {
      const c: Record<string, unknown> = {}; for (const m of ["select", "eq", "is", "order", "range"]) c[m] = () => c;
      c.insert = (row: Record<string, unknown>) => { sent = row; return c; };
      c.maybeSingle = async () => ({ data: t === "shopping_periods" ? periodRow({ user_id: "user-a" }) : null, error: null });
      c.single = async () => (code ? { data: null, error: { code } } : { data: { ...lineRow(LINE_ID, "Oats", null), ...sent }, error: null });
      c.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(res);
      return c;
    } }) as unknown as SupabaseClient;
    const add = (code: string | null, storePlaceId?: string) => createLine(db(code), "user-a", PERIOD_ID, { ...draft, storePlaceId }, uuid("c2"));
    expect(await add(null, "osm:node/1")).toMatchObject({ name: "Oats", storePlaceId: "osm:node/1", purchaseConversionStatus: "estimated" });
    expect(sent).toMatchObject({ user_id: "user-a", store_place_id: "osm:node/1" });
    await expect(add("23503", "osm:node/404")).rejects.toMatchObject({ status: 422, code: "unknown_store" });
    await expect(add("23503")).rejects.toMatchObject({ status: 503 });
    await expect(add("57014", "osm:node/1")).rejects.toMatchObject({ status: 503 });
  });
});
