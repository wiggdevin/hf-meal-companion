import { describe, expect, it } from "vitest";
import { decodeKey, encodeKey } from "./keys";

const [UUID, LOWER] = ["3F2504E0-4F89-11D3-9A0C-0305E82C3301", "3f2504e0-4f89-11d3-9a0c-0305e82c3301"];
const [ID_A, ID_B, ID_C] = ["a", "b", "c"].map((c) => `${c.repeat(8)}-${c.repeat(4)}-4${c.repeat(3)}-8${c.repeat(3)}-${c.repeat(12)}`);
describe("encodeKey, decodeKey, and phase 3 keys", () => {
  it("lowercases UUID for id-keyed entities", () => {
    for (const e of ["user_foods", "log_entries", "gut_log", "duplicate_groups"] as const)
      expect(encodeKey(e, { id: UUID })).toBe(LOWER);
  });
  it("uses YYYY-MM-DD for date-keyed entities", () => {
    expect([encodeKey("plan_days", { local_date: "2026-09-11" }),
      encodeKey("water_log", { local_date: "2026-09-11T00:00:00.000Z" })]).toEqual(["2026-09-11", "2026-09-11"]);
  });
  it("is 'settings' for user_settings", () => {
    expect([encodeKey("user_settings", {}), encodeKey("user_settings", { user_id: UUID })]).toEqual(["settings", "settings"]);
  });
  it("uses food_ref_id for user_food_prefs", () => { expect(encodeKey("user_food_prefs", { food_ref_id: UUID })).toBe(LOWER); });
  it("refuses bad rows and log_items", () => {
    for (const [e, r, re] of [["log_entries", {}, /log_entries/], ["plan_days", { local_date: "11/09/2026" }, /local_date/],
      ["user_food_prefs", { food_ref_id: "nope" }, /food_ref_id/], ["log_items", { id: UUID }, /log_items/]] as const) {
      expect(() => encodeKey(e, r)).toThrow(re);
    }
  });
  it("round-trips every synced entity", () => {
    const rows = { user_foods: { id: LOWER }, user_food_prefs: { food_ref_id: LOWER }, log_entries: { id: LOWER },
      water_log: { local_date: "2026-09-11" }, plan_days: { local_date: "2026-09-11" }, user_settings: {},
      gut_log: { id: LOWER }, duplicate_groups: { id: LOWER } };
    for (const [e, r] of Object.entries(rows)) expect(decodeKey(e as never, encodeKey(e as never, r))).toEqual(r);
  });
  it("refuses a malformed key", () => {
    for (const [e, k] of [["log_entries", "not-a-uuid"], ["plan_days", "2026-9-1"], ["user_settings", "other"]] as const) {
      expect(() => decodeKey(e, k)).toThrow(new RegExp(e));
    }
  });
  it("keys recipes and favorites_meals by id", () => {
    expect([encodeKey("recipes", { id: ID_A.toUpperCase() }), encodeKey("favorites_meals", { id: ID_A })]).toEqual([ID_A, ID_A]);
  });
  it("keys favorites_foods and favorites_recipes", () => {
    expect([encodeKey("favorites_foods", { food_ref_id: ID_B }), encodeKey("favorites_recipes", { recipe_id: ID_C })])
      .toEqual([ID_B, ID_C]);
  });
  it("decodes each phase 3 key back to its column", () => {
    expect([decodeKey("recipes", ID_A), decodeKey("favorites_foods", ID_B), decodeKey("favorites_recipes", ID_C)])
      .toEqual([{ id: ID_A }, { food_ref_id: ID_B }, { recipe_id: ID_C }]);
  });
  it("refuses missing recipe_id", () => expect(() => encodeKey("favorites_recipes", { id: "nope" })).toThrow(TypeError));
});
