import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AccountHandle } from "@/lib/device/account";
import { resetTestAccount } from "@/tests/helpers/account";
import { loadAccountFoodSnapshot, loadOwnedFoodRefs } from "./food-refs";
import { starterFood } from "@/lib/foods/starter";
import { uuidV5 } from "@/lib/foods/uuid5";

let a: AccountHandle;
function mq(rows: unknown[], opts?: { key?: string; filters?: unknown[][]; cursors?: (string | null)[] }) {
  let after: string | null = null;
  const q = { select: vi.fn((_s?: string) => q), order: vi.fn(() => q),
    eq: vi.fn((...x: unknown[]) => { opts?.filters?.push(x); return q; }),
    in: vi.fn((...x: unknown[]) => { opts?.filters?.push(x); return Promise.resolve({ data: rows, error: null }); }),
    gt: vi.fn((_k: string, c: string) => { after = c; return q; }),
    limit: vi.fn((n: number) => {
      opts?.cursors?.push(after);
      const data = opts?.key ? rows.filter((r) => !after || (r as Record<string, string>)[opts.key!] > after).slice(0, n) : rows;
      return Promise.resolve({ data, error: null });
    }) };
  return q;
}
const db = (tables: Record<string, unknown>) => ({ from: vi.fn((t: string) => tables[t]) }) as unknown as SupabaseClient;
const join = (id: string, user_food_id: string, user_id: string) => ({ id, user_food_id, user_foods: { user_id } });
const filters: unknown[][] = [];
beforeEach(async () => { filters.length = 0; a = await resetTestAccount(); });
it("keeps only requested ref rows joined to the bound account", async () => {
  const refs = mq([join("own-ref", "own-food", a.userId), join("foreign-ref", "own-food", "other"),
    join("extra-ref", "extra-food", a.userId)], { filters });
  expect(await loadOwnedFoodRefs(a, ["own-food"], db({ food_refs: refs }))).toEqual([{ id: "own-ref", user_food_id: "own-food" }]);
  expect(filters).toEqual(expect.arrayContaining([["user_foods.user_id", a.userId], ["user_food_id", ["own-food"]]]));
});
it("loads canonical Foods rows without sync changes and discards another owner", async () => {
  const userFoods = mq([{ id: "mine", user_id: a.userId, name: "Tofu", note: "No more than a cup", created_at: "2026-09-20" },
    { id: "theirs", user_id: "other", name: "Peanuts", created_at: "2026-09-20" }], { filters });
  const prefs = mq([{ food_ref_id: "ref-mine", user_id: a.userId, status: "eats" },
    { food_ref_id: "ref-theirs", user_id: "other", status: "avoid" }], { filters });
  const refs = mq([join("ref-mine", "mine", a.userId), join("ref-theirs", "theirs", "other")]);
  const s = await loadAccountFoodSnapshot(a, db({ user_foods: userFoods, user_food_prefs: prefs, food_refs: refs }));
  expect([s.foods.map((r) => r.id), s.foods[0].note, s.prefs.map((r) => r.food_ref_id), s.refs])
    .toEqual([["mine"], "No more than a cup", ["ref-mine"], [{ id: "ref-mine", user_food_id: "mine" }]]);
  expect(filters).toEqual([["user_id", a.userId], ["user_id", a.userId]]);
  expect([userFoods.select.mock.calls[0][0], refs.in.mock.calls[0]])
    .toEqual([expect.stringContaining("note"), ["user_food_id", ["mine"]]]);
});
it("repairs the canonical legacy whey row before projecting Avoids", async () => {
  const food = starterFood("whey-protein-powder", "avoid");
  const id = await uuidV5("6ba7b810-9dad-11d1-80b4-00c04fd430c8", `legacy-food:${a.userId}:${food.id}`);
  const read = mq([{ id, user_id: a.userId, name: food.name, kind: "custom", brand: null, ingredients_text: null,
    allergen_tags: [], catalog_food_id: null, deleted_at: null, per_100g: {}, rev: 1, created_at: "2026-09-20" }]);
  const prefs = mq([{ user_id: a.userId, food_ref_id: "ref-whey", status: "avoid" }]);
  const refs = mq([join("ref-whey", id, a.userId)]);
  const upd = { update: vi.fn(() => upd), eq: vi.fn(() => upd), is: vi.fn(() => upd), select: vi.fn(() => upd),
    maybeSingle: vi.fn(() => Promise.resolve({ data: { id, rev: 2 }, error: null })) };
  let calls = 0;
  const client = { from: vi.fn((t: string) => t === "user_foods"
    ? (++calls === 1 ? read : upd) : t === "user_food_prefs" ? prefs : refs) } as unknown as SupabaseClient;
  const s = await loadAccountFoodSnapshot(a, client);
  expect([Number(s.foods[0].per_100g?.energy_kcal ?? 0) > 0, s.prefs[0].status]).toEqual([true, "avoid"]);
  expect(upd.update).toHaveBeenCalledOnce();
});
it("reads every page of foods and preferences instead of stopping at 1,000", async () => {
  const allFoods = Array.from({ length: 1001 }, (_, i) =>
    ({ id: `food-${String(i).padStart(4, "0")}`, user_id: a.userId, name: `Food ${i}`, created_at: "2026-09-20" }));
  const allPrefs = Array.from({ length: 1001 }, (_, i) =>
    ({ food_ref_id: `ref-${String(i).padStart(4, "0")}`, user_id: a.userId, status: "eats" }));
  const cursors = { user_foods: [] as (string | null)[], user_food_prefs: [] as (string | null)[] };
  const foods = mq(allFoods, { key: "id", cursors: cursors.user_foods });
  const prefs = mq(allPrefs, { key: "food_ref_id", cursors: cursors.user_food_prefs });
  const s = await loadAccountFoodSnapshot(a, db({ user_foods: foods, user_food_prefs: prefs, food_refs: mq([]) }));
  expect([s.foods.length, s.prefs.length, s.foods.at(-1)?.id, s.prefs.at(-1)?.food_ref_id])
    .toEqual([1001, 1001, "food-1000", "ref-1000"]);
  expect(cursors).toEqual({ user_foods: [null, "food-0999"], user_food_prefs: [null, "ref-0999"] });
  expect([foods.order.mock.calls[0], prefs.order.mock.calls[0], foods.gt.mock.calls[0], prefs.gt.mock.calls[0]]).toEqual([
    ["id", { ascending: true }], ["food_ref_id", { ascending: true }], ["id", "food-0999"], ["food_ref_id", "ref-0999"],
  ]);
});
