/** Phase 13 §9 R1: markLabelChecked binds checks to exact product revisions/revs and allergen scope. */
import { describe, expect, it } from "vitest";
import { markLabelChecked } from "@/lib/server/allergen-evidence";
import { mockDb } from "./_helpers";

const CAT = "3f1b1a2c-0000-4000-8000-0000000000c1";
const USR = "3f1b1a2c-0000-4000-8000-0000000000u1";
const UF = "11111111-1111-4111-8111-111111111111";
const catT = (id = 410) => ({
  food_refs: [{ id: CAT, kind: "catalog", catalog_food_id: 41, user_food_id: null }],
  catalog_food_revisions: [{ id, catalog_food_id: 41 }],
});
const usrT = (rev = 3) => ({
  food_refs: [{ id: USR, kind: "user", catalog_food_id: null, user_food_id: UF }],
  user_foods: [{ id: UF, rev }],
});

describe("markLabelChecked", () => {
  it("checks catalog rev & user rev, clears scoped allergens, and skips invisible refs", async () => {
    const db1 = mockDb({ tables: {
      food_refs: [...catT().food_refs, ...usrT().food_refs],
      catalog_food_revisions: catT().catalog_food_revisions, user_foods: usrT().user_foods,
    } });
    expect(await markLabelChecked(db1.client, "u1", [CAT, USR], ["Gluten ", "milk"], true)).toEqual({
      foodKeys: ["catalog_revision:410", `user_food:${UF}:3`], allergens: ["gluten", "dairy"], stale: [],
    });
    expect(db1.writes).toEqual([{ table: "user_allergen_checks", op: "upsert", value: [
      { user_id: "u1", food_key: "catalog_revision:410", allergen: "gluten" },
      { user_id: "u1", food_key: "catalog_revision:410", allergen: "dairy" },
      { user_id: "u1", food_key: `user_food:${UF}:3`, allergen: "gluten" },
      { user_id: "u1", food_key: `user_food:${UF}:3`, allergen: "dairy" },
    ] }]);

    const db2 = mockDb({ tables: catT() });
    await markLabelChecked(db2.client, "u1", [CAT], ["gluten"], false);
    expect(db2.writes).toEqual([{ table: "user_allergen_checks", op: "delete", value: null,
      filters: [["user_id", "u1"], ["food_key", ["catalog_revision:410"]], ["allergen", ["gluten"]]] }]);

    const db3 = mockDb({ tables: { food_refs: [] } });
    expect(await markLabelChecked(db3.client, "u1", [CAT], ["gluten"], true))
      .toEqual({ foodKeys: [], allergens: ["gluten"], stale: [] });
    expect(db3.writes).toEqual([]);
  });

  it("enforces exact-product revision/rev binding and expands shellfish to crustacean", async () => {
    for (const [tables, ref, exp, res, wrote] of [
      [catT(999), CAT, { [CAT]: 410 }, { foodKeys: [], allergens: ["gluten"], stale: [CAT] }, false],
      [catT(410), CAT, { [CAT]: 410 }, { foodKeys: ["catalog_revision:410"], allergens: ["gluten"], stale: [] }, true],
      [catT(410), CAT, undefined, { foodKeys: ["catalog_revision:410"], allergens: ["gluten"], stale: [] }, true],
      [usrT(4), USR, { [USR]: 3 }, { foodKeys: [], allergens: ["gluten"], stale: [USR] }, false],
      [usrT(3), USR, { [USR]: 3 }, { foodKeys: [`user_food:${UF}:3`], allergens: ["gluten"], stale: [] }, true],
    ] as const) {
      const db = mockDb({ tables: tables as Record<string, unknown[]> });
      expect(await markLabelChecked(db.client, "u1", [ref], ["gluten"], true, exp)).toEqual(res);
      expect(db.writes.length > 0).toBe(wrote);
    }
    const ck = mockDb({ tables: catT() });
    expect(await markLabelChecked(ck.client, "u1", [CAT], ["Shellfish"], true))
      .toEqual({ foodKeys: ["catalog_revision:410"], allergens: ["shellfish", "crustacean"], stale: [] });
    expect(ck.writes).toEqual([{ table: "user_allergen_checks", op: "upsert", value: [
      { user_id: "u1", food_key: "catalog_revision:410", allergen: "shellfish" },
      { user_id: "u1", food_key: "catalog_revision:410", allergen: "crustacean" },
    ] }]);
    const un = mockDb({ tables: catT() });
    await markLabelChecked(un.client, "u1", [CAT], ["shellfish"], false);
    expect(un.writes).toEqual([{ table: "user_allergen_checks", op: "delete", value: null,
      filters: [["user_id", "u1"], ["food_key", ["catalog_revision:410"]], ["allergen", ["shellfish", "crustacean"]]] }]);
  });
});
