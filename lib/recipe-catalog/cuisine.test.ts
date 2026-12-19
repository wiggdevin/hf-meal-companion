import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { findRecipeCandidates } from "@/lib/recipes/candidates";
import { cuisineSearchPattern, normalizeCuisineFamily } from "./cuisine";
import { searchCatalog } from "./repository";
import { ingredient, recipe } from "@/tests/recipes/fixture";

function catalogClient(revisions: Record<string, unknown>[]) {
  const calls: { table: string; method: string; args: unknown[] }[] = [];
  const from = (table: string) => {
    const data = table === "recipe_catalog_revisions" ? revisions
      : table === "recipe_catalog" ? [{ id: "recipe-1", current_revision_id: "rev-1" }] : [];
    const c: Record<string, unknown> = { then: (r: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(r) };
    ["select", "order", "range", "textSearch", "ilike", "lte", "eq", "in", "not"].forEach((m) => {
      c[m] = (...args: unknown[]) => { calls.push({ table, method: m, args }); return c; };
    });
    return c;
  };
  return { client: { from } as unknown as SupabaseClient, calls };
}
const italian = recipe({
  recipeId: "pasta", revisionId: "pasta-v1", name: "Tomato pasta", cuisine: "Italian-inspired", dishTags: ["pasta"],
});
const find = (rows: (typeof italian)[], cuisine: string, extra = {}) =>
  findRecipeCandidates(rows, { query: "", cuisine }, { profile: EMPTY_PROFILE, ...extra });
describe("cuisine family", () => {
  it.each([
    ["folds case, spacing, dashes, -inspired", normalizeCuisineFamily, [[" Italian-inspired ", "italian"],
      ["Italian inspired", "italian"], ["ITALIAN", "italian"], ["Middle–Eastern", "middle eastern"],
      ["middle  eastern", "middle eastern"]]],
    ["invents no synonym", normalizeCuisineFamily, [["Tuscan", "tuscan"], ["Chinese", "chinese"], ["inspired", "inspired"]]],
    ["wildcard-safe contains pattern", cuisineSearchPattern, [["Italian", "%italian%"],
      ["Middle-Eastern", "%middle%eastern%"], ["50%_off", "%50%off%"]]],
  ])("%s", (_n, fn, pairs) => pairs.forEach(([i, want]) => expect(fn(i)).toBe(want)));
  it("searchCatalog uses contains match on cuisine family", async () => {
    const { client, calls } = catalogClient([]);
    await searchCatalog(client, { query: "", cuisine: "Italian" });
    expect(calls.filter((c) => c.method === "ilike"))
      .toEqual([{ table: "recipe_catalog_revisions", method: "ilike", args: ["cuisine", "%italian%"] }]);
  });
  it("searchCatalog returns [] when nothing matches", async () => {
    await expect(searchCatalog(catalogClient([]).client, { query: "", cuisine: "Chinese" })).resolves.toEqual([]);
  });
  it.each([
    ["returns Italian-inspired recipe for Italian", () =>
      expect(find([italian], "Italian").candidates.map((r) => r.recipeId)).toEqual(["pasta"])],
    ["matches a request carrying -inspired", () => {
      const plain = recipe({ recipeId: "risotto", revisionId: "risotto-v1", name: "Risotto", cuisine: "Italian", dishTags: ["rice"] });
      expect(find([plain], "Italian-inspired").candidates.map((r) => r.recipeId)).toEqual(["risotto"]);
    }],
    ["returns plain empty result when unmatched", () => {
      const found = find([italian], "Chinese");
      expect(found.candidates).toEqual([]);
      expect(found.noResultReasons.join(" ")).not.toMatch(/cannot_match_any_requests/);
      expect(found.noResultReasons).toEqual(["No complete recipe matches the requested dish, cuisine, time, and effort."]);
    }],
    ["excludes family match with Avoid ingredient", () => {
      const garlic = recipe({ recipeId: "garlic-pasta", revisionId: "garlic-pasta-v1", name: "Garlic pasta",
        cuisine: "Italian-inspired", dishTags: ["pasta"],
        ingredients: [ingredient({ seq: 1, name: "pasta" }), ingredient({ seq: 2, name: "garlic", foodRefId: "ref-garlic" })] });
      const found = find([garlic, italian], "Italian", { explicitAvoidFoodRefIds: ["ref-garlic"] });
      expect([found.candidates.map((r) => r.recipeId), found.excluded.map((r) => r.revisionId)])
        .toEqual([["pasta"], ["garlic-pasta-v1"]]);
    }],
  ])("%s", (_n, fn) => fn());
});
