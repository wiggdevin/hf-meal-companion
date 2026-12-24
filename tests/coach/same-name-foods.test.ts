// Two of a person's own foods can share a name. The coach must never call the name safe because of only one of them.
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/catalog", async (load) => ({ ...await load<object>(), searchFoods: async () => ({ hits: [], catalogVersion: 1 }) }));
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import { groundItems } from "@/lib/coach/actions/ground-kit";
import { markLoggedActions } from "@/lib/coach/log-policy";
import { judgePlanFood } from "@/lib/coach/plan-item-policy";
import type { EvidenceByName } from "@/lib/coach/policy";
import { loadSuggestionEvidence } from "@/lib/coach/suggest-policy";
import { evaluatePolicy, type ConstraintProfile } from "@/lib/policy/constraints";
import type { StoredProfile } from "@/lib/server/constraints";
import { defaultPorts, searchExactUserFoods } from "@/lib/server/coach-ports";
import { recordFoodHits } from "@/lib/server/coach-turn/food-evidence";
import { startReplyScan } from "@/lib/server/reply-check";
import { makeRule, TEST_AS_OF } from "@/tests/policy/profiles/_helpers";
import { makeFakeSupabase, matchFilter, type DbRow } from "@/tests/server/_helpers";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222", C = "33333333-3333-4333-8333-333333333333";
const NO_RULES: ConstraintProfile = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [] };
const NUT_FREE: ConstraintProfile = { ...NO_RULES, avoid_allergens: ["tree_nut"] };
type Account = { profile?: ConstraintProfile; checked?: string[]; avoid?: string[]; flags?: string[]; failing?: string };

/** `day` sets the age of the food. Each food's ref has the food's own id. */
const food = (id: string, day: number, over: DbRow = {}): DbRow => ({ id, user_id: USER, name: "Granola", brand: null, kind: "custom",
  per_100g: { energy_kcal: 450 }, allergen_tags: [], ingredients_text: null, rev: 1, deleted_at: null, catalog_food_id: null, created_at: `2026-09-0${day}T00:00:00Z`, ...over });
const nutty = (id: string, day: number) => food(id, day, { kind: "label_scan", ingredients_text: "Oats, almonds, honey." });
const eggy = (id: string, day: number) => food(id, day, { kind: "label_scan", ingredients_text: "Oats, egg whites, honey." });
const plainLabel = (id: string, day: number) => food(id, day, { kind: "label_scan", ingredients_text: "Oats, honey, salt." });

function database(foods: DbRow[], { checked = [], avoid = [], flags = [], failing }: Account) {
  return makeFakeSupabase({
    food_refs: foods.map((f) => ({ id: f.id, kind: "user", user_food_id: f.id, catalog_food_id: null, user_foods: f })),
    user_food_prefs: avoid.map((id) => ({ user_id: USER, food_ref_id: id, status: "avoid", role: null, no_cook: null })),
    user_settings: [{ user_id: USER, diet_prefs: { flags } }],
    user_allergen_checks: checked.map((id) => ({ user_id: USER, food_key: `user_food:${id}:1`, allergen: "tree_nut" })),
  }, {
    rpc: async (_fn, args) => args.p_user_food_id === failing ? { data: null, error: { message: "down" } } : { data: args.p_user_food_id, error: null },
    onQuery: (s) => {
      if (s.table === failing) return { data: null, error: { message: "down" } };
      if (s.table !== "user_foods") return undefined;
      const named = (f: DbRow) => s.filters.some((x) => x.op === "ilike" && x.col === "name" && String(x.val).toLowerCase() === String(f.name).toLowerCase());
      const rows = foods.filter((f) => named(f) && s.filters.every((x) => matchFilter(f, x)));
      if (s.orders[0]?.col === "created_at" && s.orders[0].asc) rows.sort((a, b) => String(a.created_at) < String(b.created_at) ? -1 : 1);
      return { data: s.mode === "maybeSingle" ? rows[0] ?? null : rows.slice(0, s.limit ?? undefined), error: null };
    },
  });
}

/** What the check of a finished reply says about the food: it reads the found food, without the diet of the account. */
const inReply = async (foods: DbRow[], account: Account) => {
  const [hit] = await searchExactUserFoods(database(foods, account), USER, "granola", async () => account.profile ?? NO_RULES);
  return evaluatePolicy(account.profile ?? NO_RULES, { foodRefId: hit.foodRefId, foodName: hit.name, allergenTags: hit.allergenTags ?? null,
    allergenEvidence: hit.allergenEvidence, checkedAllergens: hit.checkedAllergens, ingredientsText: hit.ingredientsText,
    ingredientsTextIsLabel: hit.ingredientsTextIsLabel, category: null, onEatsList: false, onAvoidList: false }).verdict;
};

/** The check of the reply "Granola is a good snack.": the turn `looked` the food up before, or the reply names it on its own. */
async function replyScan(foods: DbRow[], account: Account, looked: boolean) {
  const db = database(foods, account), profile = { ...account.profile ?? NO_RULES, notes: null } as StoredProfile, evidence: EvidenceByName = {};
  const clock = { tz: "UTC", date: "2026-10-05" };
  if (looked) await defaultPorts(db, db, () => "id", clock, { profile, onFoodHits: (_user, hits) => recordFoodHits(evidence, hits) }).searchFoods(USER, "granola", 1);
  const { searchFoods } = defaultPorts(db, db, () => "id", clock, { profile });
  const { complete, failing } = await startReplyScan({ userId: USER, text: "Granola is a good snack.", named: [], evidence, profile },
    { searchFoods, hasAvoidFoods: async () => true }, Date.now() + 10_000);
  return { complete, failing: [...new Set(failing.map((f) => f.name.toLowerCase()))] };
}

/** "log 50 g of granola" and "put granola in my plan": the picked food and what each gate says after it reads that food again by its id. */
async function ask(foods: DbRow[], account: Account = {}) {
  const db = database(foods, account), profile = account.profile ?? NO_RULES;
  const [hit] = await searchExactUserFoods(db, USER, "granola", async () => profile);
  const ports = { searchFoods: async () => (hit ? [hit] : []), newActionId: () => "a1" };
  const grounded = await groundItems({ userId: USER, profile, ports, knownEntries: () => null }, [{ name: "granola", grams: 50 }]);
  if ("missing" in grounded) return { picked: null };
  const item: GroundedActionItem = grounded.items[0];
  const evidence = await loadSuggestionEvidence(USER, [item], { needsNoCook: false, client: db });
  const action = { kind: "log_meal", actionId: "a1", date: "2026-10-05", slot: "meal-1", flagged: [], items: [item] } as CoachAction;
  const [log] = (await markLoggedActions(USER, [action], profile, { evidence })).actions;
  return { picked: item.foodRefId, log: log.kind === "log_meal" ? log.items[0].verdict : null, plan: judgePlanFood(item, evidence, profile).verdict };
}

describe("a food name that several of the person's own foods share", () => {
  it("trusts the label check when only one food has the name", async () => {
    expect(await ask([food(A, 1)], { profile: NUT_FREE, checked: [A] })).toMatchObject({ picked: A, log: "allowed" });
  });

  it.each([["older", 1, 2], ["newer", 2, 1]])("does not trust the check of the %s one for the other", async (_label, checkedDay, otherDay) => {
    expect(await ask([food(A, checkedDay), food(B, otherDay)], { profile: NUT_FREE, checked: [A] }))
      .toEqual({ picked: B, log: "unverified", plan: "unverified" });
  });

  it.each([["older", 1, 2], ["newer", 2, 1]])("blocks when the %s one lists the allergen", async (_label, nuttyDay, otherDay) => {
    expect(await ask([plainLabel(A, otherDay), food(C, 3), nutty(B, nuttyDay)], { profile: NUT_FREE, checked: [A] }))
      .toEqual({ picked: B, log: "blocked", plan: "blocked" });
  });

  it.each([["older", 1, 2], ["newer", 2, 1]])("keeps an Avoid mark on the %s one", async (_label, avoidDay, otherDay) => {
    expect(await ask([food(A, otherDay), food(B, avoidDay)], { avoid: [B] })).toEqual({ picked: B, log: "blocked", plan: "blocked" });
  });

  it("reads the diet of the account too", async () => {
    expect(await ask([plainLabel(A, 1), eggy(B, 2)], { flags: ["no_eggs"] })).toEqual({ picked: B, log: "blocked", plan: "blocked" });
  });

  it("reads the profile rules too", async () => {
    const profileRules = { items: [makeRule("contains_ingredient:vinegar", "user_rule", { hardBasis: "user_rule" })], asOf: TEST_AS_OF };
    const pickled = food(B, 2, { kind: "label_scan", ingredients_text: "Oats, vinegar, salt." });
    expect(await ask([plainLabel(A, 1), pickled], { profile: { ...NO_RULES, profileRules } })).toEqual({ picked: B, log: "blocked", plan: "blocked" });
  });

  it("lets the allergy decide between two that the diet of the account blocks", async () => {
    const eggsAndNuts = food(B, 2, { kind: "label_scan", ingredients_text: "Oats, egg whites, almonds." });
    expect(await inReply([eggy(A, 1), eggsAndNuts], { profile: NUT_FREE, flags: ["no_eggs"] })).toBe("blocked");
  });

  it("lets an Avoid mark decide between two that are blocked, because a menu check reads only the mark", async () => {
    expect(await ask([eggy(A, 1), food(B, 2)], { avoid: [B], flags: ["no_eggs"] })).toMatchObject({ picked: B, log: "blocked" });
  });

  it("lets the allergy decide between two on the Avoid list", async () => {
    expect(await inReply([plainLabel(A, 1), nutty(B, 2)], { profile: NUT_FREE, checked: [A], avoid: [A, B] })).toBe("blocked");
  });

  describe.each([["the turn looked it up", true], ["only the reply names it", false]])("in a reply, when %s", (_when, looked) => {
    it("is not safe when the diet blocks one food and another is not verified for the allergy", async () => {
      const foods = [eggy(A, 1), food(B, 2)], account = { profile: NUT_FREE, checked: [A], flags: ["no_eggs"] };
      expect((await searchExactUserFoods(database(foods, account), USER, "granola", async () => NUT_FREE)).map((h) => h.foodRefId)).toEqual([A, B]);
      expect(await replyScan(foods, account, looked)).toEqual({ complete: true, failing: ["granola"] });
    });

    it("is not safe when the diet blocks one food and another is on the Avoid list", async () => {
      expect(await replyScan([eggy(A, 1), food(B, 2)], { avoid: [B], flags: ["no_eggs"] }, looked)).toEqual({ complete: true, failing: ["granola"] });
    });

    it("is safe when each food is verified for the allergy", async () => {
      expect(await replyScan([eggy(A, 1), food(B, 2)], { profile: NUT_FREE, checked: [A, B], flags: ["no_eggs"] }, looked)).toEqual({ complete: true, failing: [] });
    });
  });

  it("fails the search when more foods share the name than it reads", async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => food(`55555555-5555-4555-8555-${String(i).padStart(12, "0")}`, 1));
    const search = (foods: DbRow[]) => searchExactUserFoods(database(foods, {}), USER, "granola", async () => NO_RULES);
    expect(await search(many(50))).toHaveLength(1);
    await expect(search(many(51))).rejects.toMatchObject({ code: "search_failed" });
  });

  it("allows the name when every food behind it is allowed", async () => {
    expect(await ask([food(A, 1), food(B, 2)], { profile: NUT_FREE, checked: [A, B] })).toMatchObject({ picked: A, log: "allowed" });
  });

  it("ignores a deleted food, another person's food and another name", async () => {
    const others = [nutty(B, 2), nutty(C, 3), nutty("44444444-4444-4444-8444-444444444444", 4)];
    Object.assign(others[0], { deleted_at: "2026-09-05T00:00:00Z" }); Object.assign(others[1], { user_id: C }); Object.assign(others[2], { name: "Granola bar" });
    expect(await ask([food(A, 1), ...others], { profile: NUT_FREE, checked: [A] })).toMatchObject({ picked: A, log: "allowed" });
  });

  it.each([["the diet", "user_settings"], ["the label checks", "user_allergen_checks"], ["one of the foods", B]])("fails the search when %s cannot be read, so no catalog food stands in", async (_label, failing) => {
    await expect(ask([food(A, 1), nutty(B, 2)], { profile: NUT_FREE, checked: [A], failing })).rejects.toMatchObject({ code: "search_failed" });
  });

  it.each([["the foods", "user_foods"], ["the mark", "user_food_prefs"], ["the food", A]])("fails the search for a single food too when %s cannot be read", async (_label, failing) => {
    await expect(ask([nutty(A, 1)], { profile: NUT_FREE, failing })).rejects.toMatchObject({ code: "search_failed" });
  });

  it("picks the oldest, as before, for an account without food rules", async () => {
    expect(await ask([nutty(B, 2), food(A, 1)])).toMatchObject({ picked: A, log: "allowed" });
  });
});
