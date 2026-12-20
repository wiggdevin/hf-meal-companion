import { beforeEach, describe, expect, it } from "vitest";
import { loadConstraints, saveConstraints, type Profile } from "./constraints-client";
import { bindTestAccount, failFetch, jsonFetch } from "@/tests/helpers/coloc-client-harness";

beforeEach(bindTestAccount);
const profile: Profile = {
  avoid_allergens: ["gluten", "dairy", "apple"], avoid_food_ref_ids: [],
  banned_categories: ["simple_sugars"], conditions: [], notes: null,
};
describe("constraints client", () => {
  it.each([
    ["network drop", { baseRev: 0, avoidAllergens: ["soy"] }, 0, failFetch(), { status: "error", message: "Could not save. Try again." }],
    ["conflict (server copy wins)", { baseRev: 3 }, 3, jsonFetch(409, { value: profile, current_rev: 7 }),
      { status: "conflict", profile, rev: 7 }],
    ["pending historical rule removal", { baseRev: 3, avoidAllergens: [] }, 3, jsonFetch(409, { error: "rule_review_required" }),
      { status: "error", message: "Review the older food rules above before removing one." }],
    ["unexpected refusal", { baseRev: 1, avoidAllergens: [] }, 1, jsonFetch(422, { message: "gluten" }),
      { status: "error", message: "Could not save." }],
  ])("saveConstraints: %s", async (_l, patch, rev, fetchImpl, expected) =>
    expect(saveConstraints(patch, rev, { fetchImpl })).resolves.toEqual(expected));
  it.each([["network drop", failFetch()], ["401 refusal", jsonFetch(401, {})]])("loadConstraints returns null on %s",
    async (_l, fetchImpl) => expect(loadConstraints({ fetchImpl })).resolves.toBeNull(),);
});
