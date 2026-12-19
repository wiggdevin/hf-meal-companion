/** Spec 3.5 canary for lib/server/stores.ts: user_stores isolation and concurrent 12-store cap. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient as testAdmin } from "@/tests/helpers/supabase";
import { LOCAL_READY, authReq, createAccountPool, setLocalPublicEnv, type LocalAccount } from "./_admin-helpers";

const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));

import { DELETE, GET, PATCH, PUT } from "@/app/api/shopping/stores/route";
import { POST as IMPORT } from "@/app/api/shopping/stores/import/route";
import { resetRateLimits } from "@/lib/server/ratelimit";

const PATH = "/api/shopping/stores";
const req = (a: LocalAccount, method: string, body?: unknown, path = PATH, claimedId?: string) =>
  authReq(a, path, { method, body, claimedId });
const put = (a: LocalAccount, placeId: string, name: string, claimedId?: string) =>
  PUT(req(a, "PUT", { placeId, name }, PATH, claimedId));
const patch = (a: LocalAccount, body: Record<string, unknown>) => PATCH(req(a, "PATCH", body));
const del = (a: LocalAccount, placeId: string) => DELETE(req(a, "DELETE", { placeId }));
const imp = (a: LocalAccount, stores: { id: string | null; name: string }[]) => IMPORT(req(a, "POST", { stores }, `${PATH}/import`));
const ok = async (res: Promise<Response>, status = 200) => expect((await res).status).toBe(status);

describe.skipIf(!LOCAL_READY)("saved stores isolation (canary)", () => {
  let admin: SupabaseClient;
  let a: LocalAccount;
  let b: LocalAccount;
  const pool = createAccountPool("stores", () => admin);
  const previous = process.env.RECIPE_PLANNING_USER_IDS;
  const allow = (...accts: LocalAccount[]) => {
    process.env.RECIPE_PLANNING_USER_IDS = accts.map((x) => x.id).join(",");
    resetRateLimits();
  };
  const rowsOf = async (id: string) => {
    const { data, error } = await admin.from("user_stores")
      .select("place_id,name,aisle_order,suggested_order,suggested_at,rev").eq("user_id", id).order("place_id");
    if (error) throw error;
    return data;
  };
  const keepB = async (fn: (bRows: Awaited<ReturnType<typeof rowsOf>>) => Promise<void>) => {
    const before = await rowsOf(b.id);
    resetRateLimits();
    await fn(before);
    expect(await rowsOf(b.id)).toEqual(before);
  };

  beforeAll(async () => {
    setLocalPublicEnv();
    admin = testAdmin();
    routeAdmin.client = admin;
    [a, b] = await Promise.all([pool.create("a"), pool.create("b")]);
    allow(a, b);
    await ok(put(b, "canary", "B canary"));
    await patch(b, { op: "set_order", placeId: "canary", order: ["frozen", "produce"], rev: 1 });
    await patch(b, { op: "suggest", placeId: "canary", order: ["produce"] });
    await ok(put(b, "b-only", "B only"));
  });
  afterAll(async () => { process.env.RECIPE_PLANNING_USER_IDS = previous; await pool.cleanup(); });

  it("A's save lands on A's row only, even with B's id claimed", () => keepB(async () => {
    await ok(put(a, "canary", "A's own"));
    expect((await put(a, "claim", "x", b.id)).status).toBeGreaterThanOrEqual(400);
    expect((await rowsOf(a.id)).map((r) => r.place_id)).toEqual(["canary"]);
  }));

  it("A cannot edit, delete or read a store only B saved", () => keepB(async (before) => {
    const suggestedAt = before.find((r) => r.place_id === "canary")?.suggested_at;
    expect(suggestedAt).toBeTruthy();
    for (const edit of [
      { op: "set_order", placeId: "b-only", order: ["pantry"], rev: 1 },
      { op: "suggest", placeId: "b-only", order: ["pantry"] },
      { op: "dismiss_suggestion", placeId: "b-only", suggestedAt },
    ]) expect([404, 409]).toContain((await patch(a, edit)).status);
    await ok(del(a, "b-only"));
    expect((await (await GET(req(a, "GET"))).json()).stores.map((s: { name: string }) => s.name)).toEqual(["A's own"]);
  }));

  it("A's delete of the shared id removes A's store and leaves B's", () => keepB(async () => {
    await ok(del(a, "canary"));
    expect(await rowsOf(a.id)).toEqual([]);
  }));

  it("A's import never overwrites B's store and keeps A's own", () => keepB(async () => {
    await ok(imp(a, [{ id: "b-only", name: "Imported" }, { id: "canary", name: "Removed" }, { id: null, name: "Legacy" }]));
    expect((await rowsOf(a.id)).map((r) => [r.place_id, r.name])).toEqual([["b-only", "Imported"]]);
  }));

  it("A's session client can neither write a store nor read B's", async () => {
    const before = { a: await rowsOf(a.id), b: await rowsOf(b.id) };
    expect((await a.client.from("user_stores").insert({ user_id: a.id, place_id: "direct", name: "x" })).error).not.toBeNull();
    await a.client.from("user_stores").update({ name: "hijack" }).eq("user_id", b.id);
    await a.client.from("user_stores").delete().eq("user_id", b.id);
    expect((await a.client.from("user_stores").select("place_id").eq("user_id", b.id)).data ?? []).toEqual([]);
    expect({ a: await rowsOf(a.id), b: await rowsOf(b.id) }).toEqual(before);
  });

  it("holds the 12-store cap when saves arrive at once", async () => {
    const c = await pool.create("c");
    allow(a, b, c);
    const statuses = (await Promise.all(Array.from({ length: 20 }, (_, i) => put(c, `s${i}`, `Store ${i}`)))).map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(12);
    expect(statuses.filter((s) => s === 409)).toHaveLength(8);
    expect(await rowsOf(c.id)).toHaveLength(12);
  });

  it("answers two saves of the same twelfth store alike, never a false limit error", async () => {
    const d = await pool.create("d");
    allow(a, b, d);
    for (let i = 0; i < 11; i++) await ok(put(d, `s${i}`, `S${i}`));
    for (let round = 0; round < 6; round++) {
      const id = `twelfth-${round}`;
      expect((await Promise.all([1, 2].map((n) => put(d, id, `Twelfth ${n}`)))).map((r) => r.status)).toEqual([200, 200]);
      await ok(del(d, id));
    }
    expect(await rowsOf(d.id)).toHaveLength(11);
  });

  it("keeps a removed store out of a later import and continues its rev on a re-save", async () => {
    const e = await pool.create("e");
    allow(a, b, e);
    await ok(put(e, "gone", "Gone"));
    await ok(patch(e, { op: "set_order", placeId: "gone", order: ["produce"], rev: 1 }));
    await ok(del(e, "gone"));
    await ok(imp(e, [{ id: "gone", name: "Old phone" }, { id: "kept", name: "Kept" }]));
    expect((await rowsOf(e.id)).map((r) => r.place_id)).toEqual(["kept"]);
    await ok(put(e, "gone", "Gone again"));
    expect((await rowsOf(e.id)).find((r) => r.place_id === "gone")?.rev).toBeGreaterThan(2);
    await ok(patch(e, { op: "set_order", placeId: "gone", order: ["frozen"], rev: 2 }), 409);
  });
});
