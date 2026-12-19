// tests/sync/membership-backfill-on-ref-create-db.test.ts
// Proves get_or_create_food_ref (20261207090000) backfills the caller's existing mark onto newly minted refs.
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestUsers, HAS_BRANCH } from "../helpers/supabase";
import { dropCatalogFoods, seedCatalogFood } from "../log/fixtures";

const run = HAS_BRANCH ? describe : describe.skip;
const CATALOG_PREFIX = "backfill-ref-create-";

run("get_or_create_food_ref backfills an existing membership mark onto a new ref", () => {
  let admin: SupabaseClient; let userId: string; let otherUserId: string; let otherClient: SupabaseClient;
  const [nameNorms, foodIds]: [string[], string[]] = [[], []];
  const insertFood = async (name: string, ownerId = userId) => {
    const { data, error } = await admin.from("user_foods").insert({ user_id: ownerId, name, kind: "custom" }).select("id").single();
    expect(error).toBeNull(); foodIds.push(data!.id as string); return data!.id as string;
  };
  const mintRef = async (foodId: string, ownerId = userId, client = admin) => {
    const r = await client.rpc("get_or_create_food_ref",
      { p_user_id: ownerId, p_kind: "user", p_catalog_food_id: null, p_user_food_id: foodId });
    expect(r.error).toBeNull(); return r.data as string;
  };
  const mark = async (name: string, status: "eats" | "avoid", note: string | null = null, rev = 1) => {
    expect((await admin.rpc("set_food_membership",
      { p_user: userId, p_name_norm: name, p_status: status, p_note: note, p_rev: rev })).error).toBeNull();
  };
  const prefOf = async (refId: string, ownerId = userId) =>
    (await admin.from("user_food_prefs").select("status,note,rev").eq("user_id", ownerId).eq("food_ref_id", refId).maybeSingle()).data;
  const freshName = (prefix: string) => { const n = `${prefix} ${crypto.randomUUID()}`; nameNorms.push(n.toLowerCase()); return n; };

  beforeAll(async () => {
    const u = await createTestUsers();
    admin = u.admin; userId = u.a.userId; otherUserId = u.b.userId; otherClient = u.b.client;
  });
  afterAll(async () => {
    if (!admin) return;
    if (nameNorms.length) {
      await admin.from("food_membership_revisions").delete().in("user_id", [userId, otherUserId]).in("name_norm", nameNorms);
    }
    if (foodIds.length) await admin.from("user_foods").delete().in("user_id", [userId, otherUserId]).in("id", foodIds);
    await dropCatalogFoods(admin, CATALOG_PREFIX);
  });

  it("backfills same-name refs (idempotently), notes at rev 1, catalog refs, and mixed casing", async () => {
    const name = freshName("Backfill Test Food");
    const foodA = await insertFood(name); const refA = await mintRef(foodA);
    await mark(name, "eats"); expect(await prefOf(refA)).toMatchObject({ status: "eats", rev: 1 });
    const refB = await mintRef(await insertFood(`${name}, variant`));
    expect([refB !== refA, (await prefOf(refB))?.status]).toEqual([true, "eats"]);
    expect([await mintRef(foodA), await prefOf(refA)]).toMatchObject([refA, { status: "eats", rev: 1 }]);

    const noted = freshName("Backfill Note Food");
    await mintRef(await insertFood(noted)); await mark(noted, "avoid", null, 1); await mark(noted, "avoid", "flares a migraine", 5);
    expect(await prefOf(await mintRef(await insertFood(`${noted}, variant`))))
      .toMatchObject({ status: "avoid", note: "flares a migraine", rev: 1 });

    const cat = freshName("Backfill Catalog Food");
    const first = await seedCatalogFood(admin, userId,
      { sourceId: `${CATALOG_PREFIX}${crypto.randomUUID()}`, description: cat, per100g: { energy_kcal: 100 } });
    await mark(cat, "eats");
    const second = await seedCatalogFood(admin, userId,
      { sourceId: `${CATALOG_PREFIX}${crypto.randomUUID()}`, description: `${cat}, raw`, per100g: { energy_kcal: 95 } });
    expect([second.foodRefId !== first.foodRefId, await prefOf(second.foodRefId)]).toMatchObject([true, { status: "eats", rev: 1 }]);

    const mixed = freshName("MiXeD CaSe BackFILL Food");
    const m1 = await mintRef(await insertFood(mixed.toUpperCase())); await mark(mixed.toLowerCase(), "avoid");
    const m2 = await mintRef(await insertFood(mixed.toLowerCase()));
    expect([m2 !== m1, (await prefOf(m2))?.status]).toEqual([true, "avoid"]);
  });
  it("stays scoped to the caller and leaves untouched names neutral", async () => {
    const shared = freshName("Cross User Backfill Food");
    const aRef = await mintRef(await insertFood(shared, userId)); await mark(shared, "avoid");
    const bRef = await mintRef(await insertFood(`${shared}, variant`, otherUserId), otherUserId, otherClient);
    expect([bRef !== aRef, await prefOf(bRef, otherUserId), (await prefOf(aRef, userId))?.status]).toEqual([true, null, "avoid"]);
    expect(await prefOf(await mintRef(await insertFood(`Untouched ${crypto.randomUUID()}`)))).toBeNull();
  });
});
