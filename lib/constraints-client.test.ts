import { beforeEach, describe, expect, it } from "vitest";
import { addAllergens, loadConstraints, saveConstraints, type Profile } from "./constraints-client";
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
  describe("addAllergens", () => {
    /** Answers in this order, and keeps what was sent. */
    const server = (...answers: [status: number, body: unknown][]) => {
      const sent: unknown[] = [];
      const fetchImpl = (async (_url: string, init?: RequestInit) => {
        if (init?.method === "PUT") sent.unshift(JSON.parse(String(init.body)));
        const [status, body] = answers.shift()!; return new Response(JSON.stringify(body), { status });
      }) as unknown as typeof fetch;
      return { sent, fetchImpl };
    };
    const own = { profile, rev: 3 }, moved = { ...profile, avoid_allergens: ["gluten", "egg"] };
    it("adds the new names and keeps the ones that are there", async () => {
      const { sent, fetchImpl } = server([200, own], [200, { profile, rev: 4 }]);
      await addAllergens(["kiwi", "dairy"], { fetchImpl });
      expect(sent).toEqual([{ baseRev: 3, avoidAllergens: ["gluten", "dairy", "apple", "kiwi"] }]);
    });
    it("sends nothing for a name that the rules hold", async () => {
      const { sent, fetchImpl } = server([200, own]);
      await addAllergens(["dairy"], { fetchImpl }); expect(sent).toEqual([]);
    });
    it("adds to what another phone saved in between, once", async () => {
      const again = server([200, own], [409, { value: moved, current_rev: 7 }], [200, { profile: moved, rev: 8 }]);
      await addAllergens(["kiwi"], { fetchImpl: again.fetchImpl }); expect(again.sent[0]).toEqual({ baseRev: 7, avoidAllergens: ["gluten", "egg", "kiwi"] });
      const twice = server([200, own], [409, { value: moved, current_rev: 7 }], [409, { value: moved, current_rev: 8 }]);
      await expect(addAllergens(["kiwi"], { fetchImpl: twice.fetchImpl })).rejects.toThrow("Could not save.");
    });
    it.each([["no answer", failFetch()], ["a refusal", server([200, own], [500, {}]).fetchImpl]])("throws on %s, so no card says that it is added", async (_l, fetchImpl) =>
      expect(addAllergens(["kiwi"], { fetchImpl })).rejects.toThrow("Could not save."));
  });
});
