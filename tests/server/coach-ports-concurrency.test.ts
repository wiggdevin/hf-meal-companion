import { expect, it } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { searchExactUserFoods } from "@/lib/server/coach-ports";
import { makeQueryBuilder } from "./_helpers";
import { deferred, flush } from "./_ports_helpers";
const ROW = { id: "user-food-1", name: "Grandma's chili", brand: null, per_100g: { energy_kcal: 200 },
  allergen_tags: [], rev: 3, ingredients_text: "Water, sugar, salt, dried beans.", kind: "custom" };
it("searchExactUserFoods issues allergen-evidence and check reads alongside the ref/pref chain", async () => {
  const calls: string[] = [];
  const src = { rpc: deferred(), user_food_prefs: deferred(), food_allergen_evidence: deferred(), user_allergen_checks: deferred() };
  const admin = {
    from: (t: string) => {
      if (t !== "user_foods") calls.push(t);
      return makeQueryBuilder(() => (t === "user_foods"
        ? { data: [ROW], error: null } : src[t as keyof typeof src].promise), t);
    },
    rpc: () => { calls.push("rpc:get_or_create_food_ref"); return src.rpc.promise; },
  } as never;
  const pending = searchExactUserFoods(admin, "u1", "chili", async () => EMPTY_PROFILE);
  await flush();
  for (const c of ["rpc:get_or_create_food_ref", "food_allergen_evidence", "user_allergen_checks"]) expect(calls).toContain(c);
  expect(calls).not.toContain("user_food_prefs");
  src.rpc.resolve({ data: "ref-1", error: null });
  await flush(3);
  expect(calls).toContain("user_food_prefs");
  src.user_food_prefs.resolve({ data: null, error: null });
  for (const k of ["food_allergen_evidence", "user_allergen_checks"] as const) src[k].resolve({ data: [], error: null });
  expect(await pending).toMatchObject([{ foodRefId: "ref-1", name: "Grandma's chili" }]);
});
