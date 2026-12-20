/** Adopting a bundled food (lib/foods/adopt-client.ts) and the reopen seed (lib/recipes/use-recipe-sheet.ts). */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dbFood } from "@/lib/food-db";
import { adoptBundledFood, adoptedSnapshot, bundledFoodUserId, per100gFromBundled,
  rememberAdopted, type AdoptedSnapshot } from "@/lib/foods/adopt-client";
import { draftFromWire, readAdoptedBundledFood, seededDraft } from "@/lib/recipes/use-recipe-sheet";
import { provisionalNutrients } from "@/lib/recipes-client";
import { allOps, getRow, META_STORE, openAccountDb } from "@/lib/sync/idb";
import { createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";
import { resetTestAccount } from "@/tests/helpers/account";
import type { AccountHandle } from "@/lib/device/account";

const mocks = vi.hoisted(() => ({ browserClient: vi.fn<() => SupabaseClient>() }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: mocks.browserClient }));
let h: AccountHandle;
const [CHICKEN, OTHER] = ["chicken-breast-roasted", "22222222-2222-4222-8222-222222222222"];
const wire = (id: string) => draftFromWire({ seq: 1, food_ref_id: id, qty: 1, unit: "g",
  grams: 100, state: "cooked", food_revision_id: null });
const stub = (rev: number, ref: string) => ({
  auth: { getClaims: async () => ({ data: { claims: { sub: "user-a" } } }) },
  from: () => ({ upsert: () => ({ select: () => ({ single: async () => ({ data: { rev }, error: null }) }) }) }),
  rpc: async () => ({ data: ref, error: null }) }) as unknown as SupabaseClient;
const reader = (rows: { food_refs?: unknown; user_foods?: unknown }) => ({
  from: (t: "food_refs" | "user_foods") => ({ select: () => ({ eq: () => ({ single: async () =>
    rows[t] === undefined ? { data: null, error: { message: "not found" } } : { data: rows[t], error: null } }) }) }),
}) as unknown as SupabaseClient;
beforeEach(async () => { h = await resetTestAccount(); globalThis.indexedDB = new IDBFactory(); mocks.browserClient.mockReset(); });
afterEach(async () => { h = await resetTestAccount(); });

it("writes scoped adoption ops, preserves concurrent snapshots, fails without IDB, and hydrates cold seeds", async () => {
  expect(await adoptBundledFood(CHICKEN, { client: stub(3, "ref-x") }))
    .toEqual({ foodRefId: "ref-x", per100g: per100gFromBundled(dbFood(CHICKEN)!) });
  const id = await bundledFoodUserId(CHICKEN, h.userId);
  const [op] = (await allOps(h)).filter((e) => e.entity === "user_foods");
  expect(op).toMatchObject({ kind: "update", base_rev: 3, entity_id: id });
  expect(op.payload).toMatchObject({ id, user_id: h.userId, kind: "custom", name: "Chicken breast, roasted" });
  expect([op.payload.rev, await getRow(h, "user_foods", id)])
    .toEqual([undefined, expect.objectContaining({ rev: 3, kind: "custom" })]);
  const [other, legacy] = [await bundledFoodUserId(CHICKEN, OTHER), await bundledFoodUserId(CHICKEN)];
  expect([legacy, other !== id, id !== legacy]).toEqual(["82edd001-2a46-52cc-8559-9372c6f2afb1", true, true]);
  h = await resetTestAccount(OTHER); globalThis.indexedDB = new IDBFactory();
  await adoptBundledFood(CHICKEN, { client: stub(1, "ref-y") });
  const [otherOp] = (await allOps(h)).filter((e) => e.entity === "user_foods");
  expect([otherOp.entity_id, otherOp.payload.user_id]).toEqual([other, OTHER]);
  await Promise.all([rememberAdopted(h, "ref-a", { name: "Food A", per100g: { energy_kcal: 100 } }),
    rememberAdopted(h, "ref-b", { name: "Food B", per100g: { energy_kcal: 200 } })]);
  const idx = ((await (await openAccountDb(h)).get(META_STORE, "adopted_foods")) as Record<string, AdoptedSnapshot>) ?? {};
  expect([idx["ref-a"].name, idx["ref-b"].name, (await adoptedSnapshot("ref-a"))?.name,
    (await adoptedSnapshot("ref-b"))?.name]).toEqual(["Food A", "Food B", "Food A", "Food B"]);
  // Run under a fresh account so no cached IDB handle masks the missing global.
  h = await resetTestAccount("33333333-3333-4333-8333-333333333333");
  (globalThis as { indexedDB?: unknown }).indexedDB = undefined;
  expect(await adoptBundledFood(CHICKEN, { client: stub(1, "ref-x") })).toBeNull();
  globalThis.indexedDB = new IDBFactory(); h = await resetTestAccount();
  expect(await adoptedSnapshot("ref-remote")).toBeUndefined();
  const read = vi.fn(async () => ({ name: "Chicken breast, roasted", per100g: per100gFromBundled(dbFood(CHICKEN)!) }));
  const seeded = await seededDraft(wire("ref-remote"), read);
  expect([read.mock.calls[0], seeded.name, (await provisionalNutrients([seeded], 1)).perServing.energy_kcal])
    .toEqual([["ref-remote"], "Chicken breast, roasted", 165]);
  mocks.browserClient.mockReturnValue(reader({ food_refs: { user_food_id: "uf-1" },
    user_foods: { name: "Chicken breast, roasted", per_100g: { energy_kcal: 165, protein: 31 } } }));
  expect(await readAdoptedBundledFood("ref-remote"))
    .toEqual({ name: "Chicken breast, roasted", per100g: { energy_kcal: 165, protein: 31 } });
  for (const r of [reader({}), reader({ food_refs: { user_food_id: "uf-gone" } })]) {
    mocks.browserClient.mockReturnValue(r); expect(await readAdoptedBundledFood("ref-x")).toBeUndefined();
  }
  mocks.browserClient.mockImplementation(() => { throw new Error("no browser client"); });
  expect(await readAdoptedBundledFood("ref-any")).toBeUndefined();
  await rememberAdopted(h, "ref-local", { name: "Local food", per100g: { energy_kcal: 90 } });
  const skip = vi.fn(async () => undefined);
  expect([(await seededDraft(wire("ref-local"), skip)).name, skip.mock.calls.length]).toEqual(["Local food", 0]);
});

describe.skipIf(!HAS_BRANCH)("adopting a bundled food on the test branch", () => {
  it("adopts it once, queues the op, saves a one-item recipe against its food ref", async () => {
    const { a, admin } = await createTestUsers(); await resetUser(a.userId); h = await resetTestAccount(a.userId);
    const adopted = await adoptBundledFood(CHICKEN, { client: a.client });
    expect(adopted?.per100g.energy_kcal).toBe(165); const ref = adopted!.foodRefId;
    expect((await adoptBundledFood(CHICKEN, { client: a.client }))?.foodRefId).toBe(ref);
    const id = await bundledFoodUserId(CHICKEN, a.userId);
    const row = await admin.from("user_foods").select("rev, name, per_100g").eq("id", id).single();
    expect([row.error, row.data?.name]).toEqual([null, "Chicken breast, roasted"]);
    const [op] = (await allOps(h)).filter((e) => e.entity === "user_foods");
    expect(op).toMatchObject({ entity: "user_foods", kind: "update", base_rev: (row.data as { rev: number }).rev, entity_id: id });
    expect([op.payload.rev, await getRow(h, "user_foods", op.entity_id)]).toEqual([undefined, expect.objectContaining({
      kind: "custom" })]);
    expect(op.payload).toMatchObject({ kind: "custom", name: "Chicken breast, roasted" });
    const recipeId = crypto.randomUUID();
    const res = await a.client.rpc("apply_sync_op", { p_user_id: a.userId, p_op: { op_id: crypto.randomUUID(),
      entity: "recipes", entity_id: recipeId, kind: "create", base_rev: null, client_ts: new Date().toISOString(),
      payload: { id: recipeId, name: "Chicken tray", servings: 1, yield_grams: null,
        items: [{ seq: 1, food_ref_id: ref, qty: 1, unit: "g", grams: 100, state: "cooked" }] } } });
    expect([res.error, (res.data as { status?: string })?.status]).toEqual([null, "applied"]);
    const item = await admin.from("recipe_items").select("seq, qty, unit, grams").eq("food_ref_id", ref).single();
    expect([item.error, item.data]).toEqual([null, { seq: 1, qty: 1, unit: "g", grams: 100 }]);
    const snap = await a.client.rpc("compute_item_snapshot", { p_food_ref_id: ref, p_grams: 100 });
    const a2 = snap.data as Record<string, { amount: number }>;
    expect([snap.error, a2.energy_kcal.amount, a2.protein.amount]).toEqual([null, 165, 31]);
  }, 30000);
});
