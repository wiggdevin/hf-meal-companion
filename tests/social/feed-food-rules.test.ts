// Each meal in the feed says whether it breaks the food rules of the person who reads it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, req, seedAccount, seedPost, type MockDb, type Row } from "./_harness";

const AUTHOR = "20000000-0000-4000-8000-000000000a02", AUTHOR_PROF = "22000000-0000-4000-8000-000000000a02";
const PEANUT = "10000000-0000-4000-8000-000000000a01", PEANUT_PROF = "11000000-0000-4000-8000-000000000a01";
const FREE = "30000000-0000-4000-8000-000000000a03", FREE_PROF = "33000000-0000-4000-8000-000000000a03";
const id = (n: number) => `55000000-0000-4000-8000-000000000a${String(n).padStart(2, "0")}`;

const state = vi.hoisted(() => ({ user: "", db: null as MockDb | null }));
vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: vi.fn(async () => ({ userId: state.user, client: state.db!.client })),
}));
vi.mock("@/lib/server/admin", () => ({ adminClient: vi.fn(() => state.db!.adminClient) }));

import * as feedRoute from "@/app/api/social/feed/route";
import { resetRateLimits } from "@/lib/server/ratelimit";
import type { SocialPostView } from "@/lib/social/types";

const meal = (n: number, title: string, names: string[] | null, extra: Row = {}) => seedPost(state.db!, {
  id: id(n), author_profile_id: AUTHOR_PROF, kind: "recipe", caption: "Weeknight bowl", meal_cost_cents: null,
  recipe_payload: { title, ...(names ? { ingredients: names.map((name) => ({ name, grams: 100 })) } : {}) }, ...extra,
});
async function marks(user: string, query = ""): Promise<Record<string, SocialPostView["ruleCheck"]>> {
  state.user = user;
  const res = await feedRoute.GET(req(`http://localhost/api/social/feed${query}`));
  expect(res.status).toBe(200);
  const { items } = await res.json() as { items: SocialPostView[] };
  return Object.fromEntries(items.map((p) => [p.id, p.ruleCheck]));
}
const rulesRow = () => state.db!.tables["public.constraint_profiles"].find((r) => r.user_id === PEANUT)!;

beforeEach(() => {
  resetRateLimits();
  const db = state.db = createMockDb({ extraTables: { "public.user_food_prefs": [] } });
  seedAccount(db, { userId: AUTHOR, profileId: AUTHOR_PROF, handle: "cook_a" });
  seedAccount(db, { userId: PEANUT, profileId: PEANUT_PROF, handle: "reader_p", settingsExtra: { diet_prefs: { flags: [] } } });
  seedAccount(db, { userId: FREE, profileId: FREE_PROF, handle: "reader_f", settingsExtra: { diet_prefs: { flags: [] } } });
  db.tables["public.constraint_profiles"].push({
    user_id: PEANUT, rev: 1, avoid_allergens: ["peanut"], avoid_food_ref_ids: [], banned_categories: [],
    custom_rules: [], conditions: [], rule_review_required: false, rule_reviewed_at: null,
  });
  db.tables["public.food_membership_revisions"].push({ user_id: PEANUT, name_norm: "tomatoes", status: "avoid" });
});
afterEach(() => vi.restoreAllMocks());

describe("food rules on the meals of the feed", () => {
  it("names the foods that break the reader's rules, from an allergy and from the Avoid list", async () => {
    meal(1, "Satay bowl", ["Chicken breast", "Peanut butter"]);
    meal(2, "Salad", ["Tomatoes, red, ripe, raw", "Broccoli"]);
    const found = await marks(PEANUT);
    expect(found[id(1)]).toEqual({ level: "breaks", text: "Breaks your food rules: Peanut butter (has peanut)." });
    expect(found[id(2)]).toEqual({ level: "breaks", text: "Breaks your food rules: Tomatoes, red, ripe, raw (on your Avoid list)." });
  });

  it("marks a meal in the list of saved posts too", async () => {
    meal(1, "Satay bowl", ["Chicken breast", "Peanut butter"]);
    state.db!.tables["social.post_reactions"].push({ post_id: id(1), viewer_profile_id: PEANUT_PROF, kind: "save_recipe", created_at: "2026-12-13T10:00:00.000Z" });
    expect((await marks(PEANUT, "?list=saved"))[id(1)]?.level).toBe("breaks");
  });

  it("says that a meal fits only when every ingredient is allowed by name", async () => {
    meal(1, "Chicken and broccoli", ["Chicken breast", "Broccoli"]);
    meal(2, "Bowl with sauce", ["Chicken breast", "Satay sauce"]);
    const found = await marks(PEANUT);
    expect(found[id(1)]?.level).toBe("fits");
    expect(found[id(2)]).toEqual({ level: "open", text: "Not verified for your food rules: Satay sauce." });
  });

  it.each<[string, string, Row]>([
    ["title", "Peanut chicken", {}],
    ["text", "Chicken", { caption: "Top with a crushed tomato" }],
    ["steps", "Chicken", { recipe_payload: { title: "Chicken", ingredients: [{ name: "Chicken breast" }], steps: ["Finish with peanuts"] } }],
  ])("does not say that a meal fits when its %s names an excluded food that the list leaves out", async (_where, title, extra) => {
    meal(1, title, ["Chicken breast"], extra);
    expect((await marks(PEANUT))[id(1)]).toEqual({ level: "open", text: "Not verified for your food rules. Its text names a food that your rules exclude." });
  });

  // What a second reader of this change got a "fits" for.
  const rules = (over: Row) => Object.assign(rulesRow(), over);
  const custom = (kind: string, text: string) => ({ id: "66000000-0000-4000-8000-000000000a01", kind, text });
  const avoid = (...names: string[]) => { state.db!.tables["public.food_membership_revisions"] = names.map((name_norm) => ({ user_id: PEANUT, name_norm, status: "avoid" })); };
  it.each<[string, Row, string[], string]>([
    ["a health condition", { conditions: ["Celiac disease"] }, ["Chicken breast"], "No ingredient breaks your food rules by its name. Not checked: your health conditions."],
    ["a cuisine rule", { custom_rules: [custom("cuisine", "Indian")] }, ["Chicken breast"], "No ingredient breaks your food rules by its name. Not checked: your rules on cuisines and habits."],
    ["a food that the food list holds back", { avoid_allergens: ["soy"] }, ["Shrimp, cooked"], "Not verified for your food rules: Shrimp, cooked."],
    ["an ingredient without a name", {}, ["Chicken breast", " "], "Not verified for your food rules: an ingredient without a name."],
  ])("never says that a meal fits with %s", async (_what, over, names, text) => {
    rules(over); meal(1, "Dinner", names);
    expect((await marks(PEANUT))[id(1)]).toEqual({ level: "open", text });
  });

  it("does not say that a meal fits when only a tag names an excluded food", async () => {
    meal(1, "Chicken", ["Chicken breast"], { tags: ["peanut"] });
    expect((await marks(PEANUT))[id(1)]?.level).toBe("open");
  });

  it.each([["peach", "Peaches"], ["olive oil", "Oil, olive"], ["cookie", "Cookies"], ["jalapeno", "Jalapeños, raw"]])(
    "knows an avoided %s as %s", async (avoided, name) => {
      avoid(avoided); meal(1, "Dinner", ["Chicken breast", name]);
      expect((await marks(PEANUT))[id(1)]).toEqual({ level: "breaks", text: `Breaks your food rules: ${name} (on your Avoid list).` });
    });

  it.each<[string, string, string]>([
    ["dairy", "Butter beans", "open"], ["dairy", "Dairy-free cheese", "open"], ["dairy", "Vegan cheese", "open"], ["dairy", "Cheddar cheese", "breaks"],
    ["shellfish", "Oyster mushrooms", "open"], ["egg", "Egg-free mayo", "open"], ["peanut", "Peanut-free granola", "open"],
    ["peanut", "Sugar-free peanut butter", "breaks"], ["egg", "Free-range eggs", "breaks"], ["dairy", "Butter beans in butter", "breaks"],
  ])("with a %s allergy, reads %s as %s", async (allergen, name, level) => {
    rules({ avoid_allergens: [allergen] }); meal(1, "Dinner", [name]);
    expect((await marks(PEANUT))[id(1)]?.level).toBe(level);
  });

  it("needs no proof for a name when the reader only keeps an Avoid list", async () => {
    rules({ avoid_allergens: [] }); meal(1, "Dinner", ["Rice", "Broccoli"]); meal(2, "Lunch", ["Rice", "Tomato soup"]);
    const found = await marks(PEANUT);
    expect(found[id(1)]?.level).toBe("fits"); expect(found[id(2)]?.level).toBe("open");
  });

  it.each<[string, unknown]>([["an ingredient list of another shape", { title: "Bowl", ingredients: { name: "Rice" } }],
    ["steps that are numbers", { title: "Bowl", ingredients: [{ name: "Chicken breast" }], steps: [1] }], ["a number for a title", { title: 7 }]])(
    "still shows the page with %s", async (_what, recipe_payload) => {
      meal(1, "Bowl", null, { recipe_payload }); meal(2, "Satay", ["Peanut butter"]);
      const found = await marks(PEANUT);
      expect(found[id(1)]?.level).toBe("open"); expect(found[id(2)]?.level).toBe("breaks");
    });

  it("says that a meal without an ingredient list is not checked, and leaves other posts alone", async () => {
    meal(1, "Mystery bowl", null);
    seedPost(state.db!, { id: id(2), author_profile_id: AUTHOR_PROF, kind: "tip", caption: "Stretch first", meal_cost_cents: null });
    const found = await marks(PEANUT);
    expect(found[id(1)]).toEqual({ level: "open", text: "No ingredient list, so this meal is not checked for your food rules." });
    expect(found[id(2)]).toBeUndefined();
  });

  it("marks each reader by their own rules, and nobody who has none", async () => {
    meal(1, "Satay bowl", ["Peanut butter"]);
    expect((await marks(PEANUT))[id(1)]?.level).toBe("breaks");
    expect((await marks(FREE))[id(1)]).toBeUndefined();
    expect((await marks(PEANUT))[id(1)]?.level).toBe("breaks");
  });

  it("shows the feed without clearing any meal when the rules cannot be read or wait for a review", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    meal(1, "Chicken and broccoli", ["Chicken breast", "Broccoli"]);
    state.db!.failOps.add("select:public.constraint_profiles");
    expect((await marks(PEANUT))[id(1)]).toEqual({ level: "open", text: "Your food rules could not be checked just now." });
    state.db!.failOps.clear();
    Object.assign(rulesRow(), { rule_review_required: true });
    expect((await marks(PEANUT))[id(1)]).toEqual({ level: "open", text: "Meals are not checked yet: confirm your food rules in Settings first." });
  });

  it("keeps the order of the feed", async () => {
    meal(1, "Satay bowl", ["Peanut butter"], { created_at: "2026-12-12T12:00:00.000Z" });
    meal(2, "Chicken", ["Chicken breast"], { created_at: "2026-12-12T11:00:00.000Z" });
    expect(Object.keys(await marks(PEANUT))).toEqual(Object.keys(await marks(FREE)));
  });
});
