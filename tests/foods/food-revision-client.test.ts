import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { currentRevisionAndIdentityFor } from "@/lib/foods/food-revision-client";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";

beforeEach(() => { bindAccount("user-a"); });
afterEach(() => { unbindAccount(); });
describe("currentRevisionAndIdentityFor", () => {
  it.each<[string, string, Record<string, Row[]>, unknown]>([
    ["catalog ref", "ref-1", {
      food_refs: [{ id: "ref-1", kind: "catalog", catalog_food_id: 12, user_food_id: null }],
      catalog_food_revisions: [{ id: 410, catalog_food_id: 12, is_active: true, description: "Trail mix", brand: "Acme" }],
    }, { revisionId: 410, identity: { description: "Trail mix", brand: "Acme" } }],
    ["user ref", "ref-2", {
      food_refs: [{ id: "ref-2", kind: "user", catalog_food_id: null, user_food_id: "food-9" }],
      user_foods: [{ id: "food-9", rev: 3, name: "Grandma's trail mix", brand: null }],
    }, { revisionId: 3, identity: { description: "Grandma's trail mix", brand: null } }],
    ["missing ref", "missing", { food_refs: [] }, null],
    ["no active catalog revision", "ref-3", {
      food_refs: [{ id: "ref-3", kind: "catalog", catalog_food_id: 5, user_food_id: null }], catalog_food_revisions: [],
    }, null],
    ["missing user food", "ref-4", {
      food_refs: [{ id: "ref-4", kind: "user", catalog_food_id: null, user_food_id: "gone" }], user_foods: [],
    }, null],
  ])("handles %s", async (_l, refId, tables, expected) => {
    expect(await currentRevisionAndIdentityFor(refId, fakeDb(tables).client)).toEqual(expected);
  });
});
