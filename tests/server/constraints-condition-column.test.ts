import { afterEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getProfile, getRuleReviewStatus } from "@/lib/server/constraints";
import { makeQueryBuilder } from "./_helpers";
const ROW = { rev: 3, conditions: ["Celiac"], notes: null, avoid_allergens: ["gluten"], avoid_food_ref_ids: [],
  banned_categories: [], custom_rules: [], rule_review_required: false, rule_reviewed_at: null };
function client(error: { code: string; message: string } | null, withColumn = false) {
  const reads: string[] = [];
  const from = (t: string) => makeQueryBuilder((s) => {
    const cols = s.selectCols ?? "";
    reads.push(cols);
    return cols.includes("condition_review_required") && error
      ? { data: null, error } : { data: withColumn ? { ...ROW, condition_review_required: true } : ROW, error: null };
  }, t);
  return { client: { from } as unknown as SupabaseClient, reads };
}
afterEach(() => vi.restoreAllMocks());
it("reads missing condition_review_required as false and logs once", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const fake = client({ code: "42703", message: "column does not exist" });
  expect(await getProfile(fake.client, "a"))
    .toMatchObject({ rev: 3, conditionReview: false, profile: { avoid_allergens: ["gluten"] } });
  expect(fake.reads).toHaveLength(2);
  expect(log).toHaveBeenCalledOnce();
  expect(await getRuleReviewStatus(fake.client, "a"))
    .toEqual({ required: false, candidateAllergens: [], candidateCategories: [], rev: 3 });
});
it("reads marker when present and fails on other errors", async () => {
  expect((await getProfile(client(null, true).client, "a")).conditionReview).toBe(true);
  await expect(getProfile(client({ code: "57014", message: "timeout" }).client, "a")).rejects.toThrow();
});
