// Proves `favorites_meals` create/delete over apply_sync_op is atomic and owner-scoped on a real DB.
import { afterAll, describe, expect, it } from "vitest";
import { HAS_BRANCH, adminClient, ensureUser, userClient } from "../helpers/supabase";
import { seedUserFood } from "../log/fixtures";
import { applySyncOp } from "./_db";

const created: string[] = [];
const favOp = (
  c: Awaited<ReturnType<typeof userClient>>, uid: string, id: string,
  kind: "create" | "delete", rev: number | null, payload: Record<string, unknown> = {},
) => applySyncOp(c, uid, {
  op_id: crypto.randomUUID(), entity: "favorites_meals", entity_id: id,
  kind, base_rev: rev, payload, client_ts: new Date().toISOString(),
});
const setup = async () => {
  const [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
  return { a, b, admin: adminClient(), aClient: await userClient(a), bClient: await userClient(b) };
};
afterAll(async () => { if (HAS_BRANCH && created.length) await adminClient().from("favorites_meals").delete().in("id", created); });

describe.skipIf(!HAS_BRANCH)("favorites_meals over apply_sync_op (the heart's server path)", () => {
  it("creates the saved meal and its items in one op, tombstones by id, and blocks cross-user refs/owners", async () => {
    const { a, b, admin, aClient, bClient } = await setup();
    const rice = await seedUserFood(admin, a.id, {
      name: `fav rice ${crypto.randomUUID()}`, per100g: { energy_kcal: 130, protein: 2.7, carbohydrate: 28, fat_total: 0.3 },
    });
    const egg = await seedUserFood(admin, a.id, {
      name: `fav egg ${crypto.randomUUID()}`, per100g: { energy_kcal: 143, protein: 12.6, carbohydrate: 0.7, fat_total: 9.5 },
    });
    const [id, stolenId, wrongOwnerId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    created.push(id, stolenId, wrongOwnerId);
    const items = [{ seq: 1, food_ref_id: rice.foodRefId, grams: 150 }, { seq: 2, food_ref_id: egg.foodRefId, grams: 100 }];

    const applied = await favOp(aClient, a.id, id, "create", null, { id, name: "Rice and egg", sort: 1, items });
    expect([applied.error, applied.data]).toMatchObject([null, { status: "applied", rev: 1 }]);
    expect((await admin.from("favorites_meals").select("user_id, name, sort, deleted_at").eq("id", id).single()).data)
      .toEqual({ user_id: a.id, name: "Rice and egg", sort: 1, deleted_at: null });
    expect((await admin.from("favorites_meal_items").select("seq, food_ref_id, grams").eq("meal_id", id).order("seq")).data
      ?.map((i) => ({ ...i, grams: Number(i.grams) }))).toEqual(items);

    const removed = await favOp(aClient, a.id, id, "delete", 1);
    expect([removed.error, removed.data]).toMatchObject([null, { status: "applied" }]);
    expect((await admin.from("favorites_meals").select("deleted_at").eq("id", id).single()).data?.deleted_at).not.toBeNull();

    const stolen = await favOp(bClient, b.id, stolenId, "create", null,
      { id: stolenId, name: "Stolen", sort: 1, items: [{ seq: 1, food_ref_id: rice.foodRefId, grams: 50 }] });
    expect(stolen.error !== null || stolen.data?.status !== "applied").toBe(true);
    expect([(await admin.from("favorites_meals").select("id").eq("id", stolenId)).data,
      (await admin.from("favorites_meal_items").select("seq").eq("meal_id", stolenId)).data]).toEqual([[], []]);

    const wrongOwner = await favOp(bClient, a.id, wrongOwnerId, "create", null, { id: wrongOwnerId, name: "Not mine", sort: 1, items: [] });
    expect(wrongOwner.error !== null || wrongOwner.data?.status !== "applied").toBe(true);
    expect((await admin.from("favorites_meals").select("id").eq("id", wrongOwnerId)).data).toEqual([]);
  });
});
