/** A closed food list hides the name family of an avoided food, not only the one food that was marked. */
import { expect, it, vi } from "vitest";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { A, eatsEvidence, worldTables } from "@/tests/helpers/world-fixtures";
import { makeQueryBuilder } from "./_helpers";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/coach/suggest-policy", async (orig) => ({
  ...(await orig<typeof import("@/lib/coach/suggest-policy")>()), loadSuggestionEvidence: async () => eatsEvidence(),
}));
const { eligibleFoods, EVIDENCE_UNAVAILABLE } = await import("@/lib/server/eligible-foods");
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const WAYS: [string, (tables: Record<string, Row[]>) => void][] = [
  ["a marked food of the same family", (t) => {
    t.user_foods.push({ id: "raw", user_id: A, name: "Chicken breast, raw" });
    t.food_refs.push({ id: "ref-raw", kind: "user", catalog_food_id: null, user_food_id: "raw" });
    t.user_food_prefs.push({ user_id: A, food_ref_id: "ref-raw", status: "avoid" });
  }],
  ["a name-only mark", (t) => { t.food_membership_revisions.push({ user_id: A, name_norm: "chicken breast", status: "avoid", rev: 2 }); }],
  ["a food avoided by a rule", (t) => {
    t.user_foods.push({ id: "raw", user_id: A, name: "Chicken breast, raw" });
    t.food_refs.push({ id: "ref-raw", kind: "user", catalog_food_id: null, user_food_id: "raw" });
    t.constraint_profiles[0].avoid_food_ref_ids = ["ref-raw"];
  }],
];

it.each(WAYS)("excludes it for %s", async (_way, avoid) => {
  const fake = fakeDb(worldTables());
  expect((await eligibleFoods(fake.client, A)).eligibleRefIds).toContain("ref-chicken");
  avoid(fake.tables);
  const answer = await eligibleFoods(fake.client, A);
  expect(answer.eligibleRefIds).toEqual(["ref-bread"]);
  expect(answer.eligibleFoodIds).toEqual(["bread"]);
  expect(answer.excluded).toContainEqual(expect.objectContaining({ refId: "ref-chicken", verdict: "blocked",
    mark: { verdict: "blocked", reason: "Chicken breast, roasted is on your Avoid list." } }));
});

it("does not apply another account's mark", async () => {
  const fake = fakeDb(worldTables());
  fake.tables.food_membership_revisions.push({ user_id: B, name_norm: "chicken breast", status: "avoid", rev: 1 });
  expect((await eligibleFoods(fake.client, A)).eligibleRefIds).toContain("ref-chicken");
});

it("gives no food as checked while the Avoid names cannot be read", async () => {
  const fake = fakeDb(worldTables());
  const from = fake.client.from.bind(fake.client);
  (fake.client as unknown as { from: unknown }).from = (table: string) => table === "food_membership_revisions"
    ? makeQueryBuilder(() => ({ data: null, error: { message: "down", code: "XX000" } }), table) : from(table);
  const answer = await eligibleFoods(fake.client, A);
  expect([answer.eligibleRefIds, answer.eligibleFoodIds, answer.preferenceFlags]).toEqual([[], [], undefined]);
  expect(answer.excluded.every((r) => r.reason === EVIDENCE_UNAVAILABLE)).toBe(true);
});
