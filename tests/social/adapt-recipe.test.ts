import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockDb, idParam, req, seedAccount, seedPost, type MockDb } from "./_harness";

const VIEWER_ID = "10000000-0000-4000-8000-000000000901";
const VIEWER_PROF = "11000000-0000-4000-8000-000000000901";
const CREATOR_ID = "20000000-0000-4000-8000-000000000902";
const CREATOR_PROF = "22000000-0000-4000-8000-000000000902";
const MINOR_ID = "30000000-0000-4000-8000-000000000903";
const OPTOUT_ID = "40000000-0000-4000-8000-000000000904";

const POST_SAFE = "55000000-0000-4000-8000-000000000901";
const POST_SHRIMP_AVOID = "55000000-0000-4000-8000-000000000902";
const POST_PEANUT_ALLERGY = "55000000-0000-4000-8000-000000000903";
const POST_THREE_WITH_BLOCKED = "55000000-0000-4000-8000-000000000904";
const POST_UNKNOWN_NUTRITION = "55000000-0000-4000-8000-000000000905";

const REF_CHICKEN = "91000000-0000-4000-8000-000000000001";
const REF_TOFU = "91000000-0000-4000-8000-000000000003";
const REF_RICE = "91000000-0000-4000-8000-000000000005";

type MockFact = {
  refId: string; name: string; nutrition: { protein: number; carbs: number; fat: number } | null;
  kind: "user" | "catalog"; catalogFoodId: number | null; catalogRevisionId: number | null;
};

const state = vi.hoisted(() => ({
  authMode: "active" as "active" | "unauth" | "mismatch",
  activeUser: "",
  db: null as MockDb | null,
  avoidNames: ["Shrimp"] as string[],
  avoidAllergens: ["peanut"] as string[],
  flags: [] as string[],
  rulesVersion: 5,
  evidenceVersion: 2,
  admittedFacts: [] as MockFact[],
  admittedUniverseIds: [] as string[],
}));

vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return {
    ...actual,
    requireUser: vi.fn(async () => {
      if (state.authMode === "unauth") throw new actual.HttpError(401, "unauthorized", "Sign in required.");
      if (state.authMode === "mismatch") throw new actual.HttpError(409, "account_mismatch", "Account mismatch.");
      return { userId: state.activeUser, client: state.db!.client };
    }),
  };
});
vi.mock("@/lib/server/admin", () => ({ adminClient: vi.fn(() => state.db!.client) }));
vi.mock("@/lib/server/account-day", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/account-day")>("@/lib/server/account-day")),
  accountDay: vi.fn(async () => ({ date: "2026-12-13", source: "client" as const })),
}));
vi.mock("@/lib/server/constraints", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/constraints")>("@/lib/server/constraints")),
  getRuleReviewStatus: vi.fn(async () => ({ required: false, rules: [], rev: 1 })),
}));
vi.mock("@/lib/server/policy-profile", () => ({
  readPolicyProfile: vi.fn(async () => ({
    rev: state.rulesVersion, instances: [],
    profile: {
      avoid_allergens: state.avoidAllergens, avoid_food_ref_ids: [], banned_categories: [],
      required_categories: [], disliked_ingredients: [], cuisines_preferred: [], conditions: [],
      profileIds: [], profileRules: { hardRules: [], allergenExclusions: [] },
    },
  })),
}));
vi.mock("@/lib/server/avoid-list", () => ({ readAvoidListNames: vi.fn(async () => state.avoidNames) }));
vi.mock("@/lib/server/candidate-foods", () => ({
  candidateFoods: vi.fn(async () => ({
    world: "closed" as const, token: { rulesVersion: state.rulesVersion, evidenceVersion: state.evidenceVersion },
    admittedRefIds: state.admittedFacts.map((f) => f.refId), admittedUniverseIds: state.admittedUniverseIds,
    excluded: [], flags: state.flags, admittedFacts: state.admittedFacts,
  })),
}));
vi.mock("@/lib/server/rules-clock", () => ({
  readRulesToken: vi.fn(async () => ({ rulesVersion: state.rulesVersion, evidenceVersion: state.evidenceVersion })),
}));
vi.mock("@/lib/server/universe-refs", () => ({ universeFoodRefs: vi.fn(async () => ({})) }));

import * as interactRoute from "@/app/api/social/posts/[id]/interact/route";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { readRulesToken } from "@/lib/server/rules-clock";
import { universeFoodRefs } from "@/lib/server/universe-refs";

const loadAdapt = () => import("@/app/api/social/posts/[id]/adapt/route");
const adaptGet = async (id: string) => (await loadAdapt()).GET(req(`http://localhost/api/social/posts/${id}/adapt`), idParam(id));
const adaptPost = async (id: string, body: unknown) => (await loadAdapt()).POST(req(`http://localhost/api/social/posts/${id}/adapt`, "POST", body), idParam(id));
const fact = (refId: string, name: string, protein: number, carbs: number, fat: number): MockFact => ({
  refId, name, nutrition: { protein, carbs, fat }, kind: "user", catalogFoodId: null, catalogRevisionId: null,
});
const defaultFacts = (): MockFact[] => [
  fact(REF_CHICKEN, "Chicken, breast, raw", 23, 0, 1.2),
  fact("91000000-0000-4000-8000-000000000002", "Turkey, breast, roasted", 29, 0, 1.0),
  fact(REF_TOFU, "Tofu, firm", 17.3, 2.8, 8.7),
  fact("91000000-0000-4000-8000-000000000004", "Cod, Pacific, cooked", 20.4, 0, 0.7),
  fact("91000000-0000-4000-8000-000000000007", "Tilapia, cooked", 26.2, 0, 2.7),
  fact(REF_RICE, "Rice, white, long-grain, cooked", 2.7, 28, 0.3),
  fact("91000000-0000-4000-8000-000000000006", "Broccoli, raw", 2.8, 6.6, 0.4),
];

const RICE_ING = { name: "Rice, white, long-grain, cooked", grams: 180 };
const CANARIES = [CREATOR_ID, "1989-02-19", "CREATOR_PRIVATE_SETTINGS_CANARY", "creator_private_flag_canary", "CREATOR_HEALTH_CANARY", "sesame"];

function resetFixture() {
  resetRateLimits();
  state.authMode = "active";
  state.activeUser = VIEWER_ID;
  state.avoidNames = ["Shrimp"];
  state.avoidAllergens = ["peanut"];
  state.flags = [];
  state.rulesVersion = 5;
  state.evidenceVersion = 2;
  state.admittedFacts = defaultFacts();
  state.admittedUniverseIds = [];
  const db = (state.db = createMockDb({
    uniqueIdTables: ["public.recipes"],
    per100g: (id) => state.admittedFacts.find((f) => f.refId === id)?.nutrition,
    onRecipeSaved: () => { state.rulesVersion += 1; state.evidenceVersion += 1; },
    extraTables: { "public.evidence_clock": [{ id: 1, evidence_rev: 2 }] },
  }));
  seedAccount(db, { userId: VIEWER_ID, profileId: VIEWER_PROF, handle: "viewer_one", displayName: "Viewer One", birthDate: "1991-04-12", tribe: "salty" });
  seedAccount(db, {
    userId: CREATOR_ID, profileId: CREATOR_PROF, handle: "creator_bowl", displayName: "Creator Bowl", birthDate: "1989-02-19", tribe: "salty", city: "Seattle",
    bio: "High protein bowls", settingsExtra: { profile_inputs: { birthDate: "1989-02-19", privateSecret: "CREATOR_PRIVATE_SETTINGS_CANARY" }, diet_prefs: { flags: ["creator_private_flag_canary"] } },
  });
  seedAccount(db, { userId: MINOR_ID, birthYear: 2012, settingsExtra: { profile_inputs: { birthDate: "2012-05-01" } } });
  seedAccount(db, { userId: OPTOUT_ID, profileId: "44000000-0000-4000-8000-000000000904", birthDate: "1990-01-10", socialOptedIn: false, skipProfile: true });
  db.tables["public.constraint_profiles"].push({ user_id: CREATOR_ID, conditions: ["CREATOR_HEALTH_CANARY"], avoid_allergens: ["sesame"] });

  const posts: Array<[string, string, string, object, number, string]> = [
    [POST_SAFE, "Simple chicken rice bowl", "salty",
      { title: "Chicken Rice Bowl", ingredients: [{ name: "Chicken, breast, raw", grams: 170 }, RICE_ING], steps: ["Season chicken", "Cook and serve over rice"] }, 90, "12:00"],
    [POST_SHRIMP_AVOID, "Garlic shrimp rice bowl", "salty",
      { title: "Garlic Shrimp Bowl", ingredients: [{ name: "Shrimp", grams: 150 }, RICE_ING], steps: ["Sear shrimp", "Serve with rice"] }, 88, "11:30"],
    [POST_PEANUT_ALLERGY, "Peanut butter rice bowl", "sweet",
      { title: "Peanut Rice Bowl", ingredients: [{ name: "Peanut Butter", grams: 32 }, RICE_ING] }, 85, "11:00"],
    [POST_THREE_WITH_BLOCKED, "Three-ingredient shrimp chicken rice bowl", "salty",
      { title: "Surf & Turf Bowl", ingredients: [{ name: "Chicken, breast, raw", grams: 150 }, RICE_ING, { name: "Shrimp", grams: 100 }] }, 86, "10:30"],
    [POST_UNKNOWN_NUTRITION, "Bowl with mystery spice blend", "salty",
      { title: "Mystery Spice Bowl", ingredients: [{ name: "Chicken, breast, raw", grams: 150 }, RICE_ING, { name: "Mystery Unverified Powder", grams: 15 }] }, 84, "10:00"],
  ];
  for (const [id, caption, tribe, recipe_payload, spectrum_score, hhmm] of posts) {
    seedPost(db, { id, author_profile_id: CREATOR_PROF, kind: "recipe", caption, tribe, city: "Seattle", tags: ["bowl"], recipe_payload, meal_cost_cents: null, spectrum_score, created_at: `2026-12-12T${hhmm}:00.000Z` });
  }
}

beforeEach(resetFixture);
afterEach(() => vi.unstubAllEnvs());

describe("JF-021: plain refusal wording on Save recipe", () => {
  it.each([
    [POST_SHRIMP_AVOID, "recipe_policy_blocked", ["Shrimp is on your Avoid list, so this meal was not saved. Adapt it instead."]],
    [POST_PEANUT_ALLERGY, "recipe_policy_blocked", ["Peanut Butter", "peanut", "Adapt it instead."]],
    [POST_UNKNOWN_NUTRITION, "recipe_unverified", ["Mystery Unverified Powder", "Adapt it instead."]],
  ])("uses plain words (no 'cannot be cloned') for %s", async (postId, code, fragments) => {
    const res = await interactRoute.POST(req(`http://localhost/api/social/posts/${postId}/interact`, "POST", { action: "save_recipe" }), idParam(postId));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error).toBe(code);
    for (const f of fragments) expect(body.message).toContain(f);
    expect(body.message).not.toMatch(/cloned/i);
  });
});

describe("JF-020: Adapt for me preview & save routes", () => {
  it("marks all ingredients pass when every ingredient fits viewer rules and saves with attribution and Adapted mark", async () => {
    const previewRes = await adaptGet(POST_SAFE);
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers.get("cache-control")).toBe("no-store");
    const preview = await previewRes.json();
    expect(preview).toMatchObject({
      title: "Chicken Rice Bowl", creator: { handle: "creator_bowl", displayName: "Creator Bowl" },
      steps: ["Season chicken", "Cook and serve over rice"], rulesToken: { rulesVersion: 5, evidenceVersion: 2 },
    });
    expect(preview.ingredients).toHaveLength(2);
    expect(preview.ingredients.every((ing: { status: string }) => ing.status === "pass")).toBe(true);
    expect(preview.before.kcal).toBeCloseTo(400.66, 1);

    const saveRes = await adaptPost(POST_SAFE, { requestId: "req-safe-1", rulesToken: preview.rulesToken, choices: [{ seq: 0, action: "keep" }, { seq: 1, action: "keep" }] });
    expect(saveRes.status).toBe(200);
    expect((await saveRes.json()).recipe).toMatchObject({
      adapted: true, name: "Chicken Rice Bowl (Adapted from @creator_bowl)",
      attribution: { postId: POST_SAFE, handle: "creator_bowl", displayName: "Creator Bowl" },
    });
    expect(state.db!.tables["public.recipes"]).toMatchObject([{ name: "Chicken Rice Bowl (Adapted from @creator_bowl)" }]);
    expect(state.db!.tables["social.post_reactions"]).toContainEqual(expect.objectContaining({ post_id: POST_SAFE, viewer_profile_id: VIEWER_PROF, kind: "save_recipe" }));
  });

  it("counts a recipe for four as four servings, on Save and on Adapt", async () => {
    Object.assign(state.db!.tables["social.posts"].find((row) => row.id === POST_SAFE)!.recipe_payload as object, { servings: 4 });
    const preview = await (await adaptGet(POST_SAFE)).json();
    expect(preview.servings).toBe(4);
    expect(preview.before.kcal).toBeCloseTo(100.17, 1);
    const saved = await interactRoute.POST(req(`http://localhost/api/social/posts/${POST_SAFE}/interact`, "POST", { action: "save_recipe" }), idParam(POST_SAFE));
    expect(saved.status).toBe(200);
    const { recipe } = await (await adaptPost(POST_SAFE, {
      requestId: "req-four", rulesToken: { rulesVersion: state.rulesVersion, evidenceVersion: state.evidenceVersion },
      choices: [{ seq: 0, action: "keep" }, { seq: 1, action: "keep" }],
    })).json();
    expect(recipe.nutrition.kcal).toBeCloseTo(100.17, 1);
    // The whole pot is written down with its servings, so one logged serving is a quarter of it.
    expect(state.db!.tables["public.recipes"]).toMatchObject([{ servings: 4, yield_grams: 350 }, { servings: 4, yield_grams: 350 }]);
    const kcal = state.db!.tables["public.recipe_revisions"].map((r) => (r.nutrients_per_serving as { energy_kcal: number }).energy_kcal);
    expect(kcal.map(Math.round)).toEqual([100, 100]);
  });

  it("names the food each ingredient was matched to, which the phone's own Avoid check needs", async () => {
    state.admittedUniverseIds = ["canned-salmon-pink"];
    state.db!.tables["social.posts"].find((row) => row.id === POST_SAFE)!.recipe_payload = {
      title: "Salmon Bowl", steps: [], ingredients: [{ name: "Canned salmon, pink", grams: 120 }, { name: "Chicken, breast, raw", grams: 170 }],
    };
    const preview = await (await adaptGet(POST_SAFE)).json();
    expect(preview.ingredients).toMatchObject([
      { status: "pass", foodDbId: "canned-salmon-pink", foodRefId: null },
      { status: "pass", foodDbId: null, foodRefId: REF_CHICKEN },
    ]);
  });

  it("blocks an Avoid ingredient, caps admitted replacements at 3, and saves the replaced recipe", async () => {
    const preview = await (await adaptGet(POST_SHRIMP_AVOID)).json();
    const [shrimp, rice] = preview.ingredients;
    expect(shrimp).toMatchObject({ status: "blocked", reasonCode: "avoid", reason: "Shrimp is on your Avoid list." });
    expect(shrimp.replacements).toHaveLength(3);
    expect(rice).toMatchObject({ status: "pass", replacements: [] });

    const picked = shrimp.replacements[0];
    const saveRes = await adaptPost(POST_SHRIMP_AVOID, {
      requestId: "req-avoid-1", rulesToken: preview.rulesToken, choices: [{ seq: 0, action: "replace", foodRefId: picked.foodRefId }, { seq: 1, action: "keep" }],
    });
    expect(saveRes.status).toBe(200);
    expect((await saveRes.json()).recipe).toMatchObject({ ingredientCount: 2, name: "Garlic Shrimp Bowl (Adapted from @creator_bowl)" });
    expect(state.db!.tables["public.recipe_items"].map((i) => i.food_ref_id)).toEqual([picked.foodRefId, REF_RICE]);
  });

  it("never offers a food the recipe already holds as a replacement", async () => {
    const preview = await (await adaptGet(POST_THREE_WITH_BLOCKED)).json();
    expect(preview.ingredients.map((i: { name: string }) => i.name)).toContain("Chicken, breast, raw");
    const offered = preview.ingredients.find((i: { status: string }) => i.status === "blocked").replacements.map((r: { foodRefId: string }) => r.foodRefId);
    expect(offered.length).toBeGreaterThan(0);
    expect(offered).not.toContain(REF_CHICKEN);
  });

  it("blocks an allergy ingredient with no safe replacement and refuses omitting (<2 left) or keeping", async () => {
    state.admittedFacts = defaultFacts().filter((f) => f.refId !== REF_TOFU);
    const preview = await (await adaptGet(POST_PEANUT_ALLERGY)).json();
    expect(preview.ingredients[0]).toMatchObject({ status: "blocked", reasonCode: "policy", replacements: [] });
    expect(preview.ingredients[0].reason).toContain("peanut");

    const omitRes = await adaptPost(POST_PEANUT_ALLERGY, { requestId: "req-omit-too-few", rulesToken: preview.rulesToken, choices: [{ seq: 0, action: "omit" }, { seq: 1, action: "keep" }] });
    expect(omitRes.status).toBe(422);
    expect((await omitRes.json()).error).toBe("too_few_ingredients");

    const keepRes = await adaptPost(POST_PEANUT_ALLERGY, { requestId: "req-keep-blocked", rulesToken: preview.rulesToken, choices: [{ seq: 0, action: "keep" }, { seq: 1, action: "keep" }] });
    expect(keepRes.status).toBe(422);
    expect((await keepRes.json()).error).toBe("recipe_policy_blocked");
    expect(state.db!.tables["public.recipes"]).toHaveLength(0);
  });

  it("allows leaving a blocked ingredient out when at least 2 ingredients remain", async () => {
    const preview = await (await adaptGet(POST_THREE_WITH_BLOCKED)).json();
    const saveRes = await adaptPost(POST_THREE_WITH_BLOCKED, {
      requestId: "req-omit-ok", rulesToken: preview.rulesToken, choices: [{ seq: 0, action: "keep" }, { seq: 1, action: "keep" }, { seq: 2, action: "omit" }],
    });
    expect(saveRes.status).toBe(200);
    expect((await saveRes.json()).recipe.ingredientCount).toBe(2);
    expect(state.db!.tables["public.recipe_items"].map((i) => i.food_ref_id)).toEqual([REF_CHICKEN, REF_RICE]);
  });

  it("keeps unknown nutrition as null (never 0) before adaptation and computes real nutrition after omitting unknown ingredient", async () => {
    const preview = await (await adaptGet(POST_UNKNOWN_NUTRITION)).json();
    expect(preview.ingredients[2]).toMatchObject({ status: "blocked", nutrition: null });
    expect(preview.before).toEqual({ kcal: null, proteinG: null, carbsG: null, fatG: null });

    const saved = await (await adaptPost(POST_UNKNOWN_NUTRITION, {
      requestId: "req-unknown-omit", rulesToken: preview.rulesToken, choices: [{ seq: 0, action: "keep" }, { seq: 1, action: "keep" }, { seq: 2, action: "omit" }],
    })).json();
    expect(saved.recipe.nutrition.kcal).toBeGreaterThan(300);
    expect(saved.recipe.nutrition.proteinG).toBeGreaterThan(35);
  });

  it("refuses saving when the author changed the recipe between opening and saving", async () => {
    const preview = await (await adaptGet(POST_SAFE)).json();
    const post = state.db!.tables["social.posts"].find((p) => p.id === POST_SAFE)!, was = post.recipe_payload as { ingredients: { name: string; grams: number }[] };
    const body = (requestId: string, recipeKey?: string) => ({ requestId, recipeKey, rulesToken: preview.rulesToken, choices: was.ingredients.map((_, seq) => ({ seq, action: "keep" })) });
    post.caption = "Another caption";
    expect((await (await adaptGet(POST_SAFE)).json()).recipeKey).toBe(preview.recipeKey);
    post.recipe_payload = { ...was, ingredients: [...was.ingredients].reverse() };
    const res = await adaptPost(POST_SAFE, body("req-changed-1", preview.recipeKey));
    expect([res.status, (await res.json()).error]).toEqual([409, "recipe_changed"]);
    expect(state.db!.tables["public.recipes"]).toHaveLength(0);
    // A phone with an older version of the app sends no key.
    expect((await adaptPost(POST_SAFE, body("req-changed-2"))).status).toBe(200);
  });

  it("refuses saving when viewer rules change between opening and saving (token moved or newly avoided)", async () => {
    const preview = await (await adaptGet(POST_SHRIMP_AVOID)).json();
    const picked = preview.ingredients[0].replacements[0];
    const body = (requestId: string) => ({ requestId, rulesToken: preview.rulesToken, choices: [{ seq: 0, action: "replace", foodRefId: picked.foodRefId }, { seq: 1, action: "keep" }] });

    state.rulesVersion = 6;
    const stale = await adaptPost(POST_SHRIMP_AVOID, body("req-stale-1"));
    expect(stale.status).toBe(409);
    expect((await stale.json()).error).toBe("rules_changed");

    state.rulesVersion = 5;
    state.avoidNames = ["Shrimp", picked.name];
    const newlyAvoided = await adaptPost(POST_SHRIMP_AVOID, body("req-stale-2"));
    expect(newlyAvoided.status).toBe(422);
    expect((await newlyAvoided.json()).error).toBe("recipe_policy_blocked");
    expect(state.db!.tables["public.recipes"]).toHaveLength(0);
  });

  describe("when one food has never been used before", () => {
    const NEW_REF = "91000000-0000-4000-8000-000000000099";
    const keepBoth = (requestId: string) => ({ requestId, rulesToken: { rulesVersion: 5, evidenceVersion: 2 }, choices: [{ seq: 0, action: "keep" }, { seq: 1, action: "keep" }] });
    beforeEach(() => {
      state.admittedUniverseIds = ["white-rice-cooked"];
      const post = state.db!.tables["social.posts"].find((p) => p.id === POST_SAFE)!;
      post.recipe_payload = { title: "Chicken Rice Bowl", ingredients: [{ name: "Chicken, breast, raw", grams: 170 }, { name: "White rice, cooked", grams: 180 }] };
      // In the database, the first reference to a food moves the evidence clock.
      vi.mocked(universeFoodRefs).mockReset().mockImplementation(async (_admin, _userId, ids) => {
        state.evidenceVersion += 1;
        return Object.fromEntries(ids.map((id) => [id, { foodRefId: NEW_REF, catalogFoodRevisionId: 7 }]));
      });
    });

    it("saves on the first try", async () => {
      expect((await adaptPost(POST_SAFE, keepBoth("req-first-use"))).status).toBe(200);
      expect(state.db!.tables["public.recipe_items"].map((i) => i.food_ref_id)).toEqual([REF_CHICKEN, NEW_REF]);
    });

    it("still refuses when the rules change during the save, before it adds the reference", async () => {
      vi.mocked(readRulesToken).mockResolvedValueOnce({ rulesVersion: 5, evidenceVersion: 2 }).mockResolvedValueOnce({ rulesVersion: 6, evidenceVersion: 2 });
      expect((await adaptPost(POST_SAFE, keepBoth("req-late-change"))).status).toBe(409);
      expect(universeFoodRefs).not.toHaveBeenCalled();
      expect(state.db!.tables["public.recipes"]).toHaveLength(0);
    });

    it("a plain save also saves on the first try, and refuses when the rules change during the save", async () => {
      const save = () => interactRoute.POST(req(`http://localhost/api/social/posts/${POST_SAFE}/interact`, "POST", { action: "save_recipe" }), idParam(POST_SAFE));
      vi.mocked(readRulesToken).mockResolvedValueOnce({ rulesVersion: 6, evidenceVersion: 2 });
      const refused = await save();
      expect([refused.status, await refused.json()]).toMatchObject([409, { error: "rules_changed", message: "Your food rules just changed. Try again." }]);
      expect(universeFoodRefs).not.toHaveBeenCalled();
      expect(state.db!.tables["public.recipes"]).toHaveLength(0);
      expect(state.db!.tables["social.post_reactions"]).toHaveLength(0);

      expect((await save()).status).toBe(200);
      expect(state.db!.tables["public.recipe_items"].map((i) => i.food_ref_id)).toEqual([REF_CHICKEN, NEW_REF]);
    });
  });

  it("refuses blocked creator, creator who left community, minor viewer, and opted-out viewer just like Save recipe", async () => {
    const keepBody = (requestId: string) => ({ requestId, rulesToken: { rulesVersion: 5, evidenceVersion: 2 }, choices: [{ seq: 0, action: "keep" }, { seq: 1, action: "keep" }] });
    state.activeUser = MINOR_ID;
    expect((await adaptGet(POST_SAFE)).status).toBe(403);
    expect((await adaptPost(POST_SAFE, keepBody("r-minor"))).status).toBe(403);

    state.activeUser = OPTOUT_ID;
    expect((await adaptGet(POST_SAFE)).status).toBe(403);

    state.activeUser = VIEWER_ID;
    state.db!.tables["social.blocks"].push({ blocker_profile_id: VIEWER_PROF, blocked_profile_id: CREATOR_PROF });
    expect((await adaptGet(POST_SAFE)).status).toBe(404);
    expect((await adaptPost(POST_SAFE, keepBody("r-blocked"))).status).toBe(404);

    state.db!.tables["social.blocks"] = [];
    state.db!.tables["public.social_accounts"].find((a) => a.user_id === CREATOR_ID)!.social_opted_in = false;
    expect((await adaptGet(POST_SAFE)).status).toBe(404);
    expect(state.db!.tables["public.recipes"]).toHaveLength(0);
  });

  it("saves once for a repeated requestId and rejects reusing the same requestId with different choices", async () => {
    const preview = await (await adaptGet(POST_SHRIMP_AVOID)).json();
    const [firstPick, secondPick] = preview.ingredients[0].replacements;
    const body1 = { requestId: "idem-req-42", rulesToken: preview.rulesToken, choices: [{ seq: 0, action: "replace", foodRefId: firstPick.foodRefId }, { seq: 1, action: "keep" }] };

    const json1 = await (await adaptPost(POST_SHRIMP_AVOID, body1)).json();
    expect(json1.idempotent).toBe(false);
    const json2 = await (await adaptPost(POST_SHRIMP_AVOID, body1)).json();
    expect(json2).toMatchObject({ idempotent: true, recipe: { recipeId: json1.recipe.recipeId, revisionId: json1.recipe.revisionId } });
    expect(state.db!.tables["public.change_log"]).toMatchObject([{ user_id: VIEWER_ID, entity: "recipes", entity_key: json1.recipe.recipeId, op: "create" }]);
    expect(state.db!.tables["public.recipes"]).toHaveLength(1);
    expect(state.db!.tables["public.recipe_revisions"]).toHaveLength(1);

    const conflict = await adaptPost(POST_SHRIMP_AVOID, { ...body1, choices: [{ seq: 0, action: "replace", foodRefId: secondPick.foodRefId }, { seq: 1, action: "keep" }] });
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error).toBe("request_id_conflict");
    expect(state.db!.tables["public.recipes"]).toHaveLength(1);
  });

  it("answers saved when the recipe is stored but the post could not be marked", async () => {
    const preview = await (await adaptGet(POST_SAFE)).json();
    const body = { requestId: "req-reaction-retry", rulesToken: preview.rulesToken, choices: [{ seq: 0, action: "keep" }, { seq: 1, action: "keep" }] };
    state.db!.failOps.add("upsert:social.post_reactions");
    expect((await adaptPost(POST_SAFE, body)).status).toBe(200);

    state.db!.failOps.clear();
    expect((await adaptPost(POST_SAFE, body)).status).toBe(200);
    expect(state.db!.tables["public.recipes"]).toHaveLength(1);
    expect(state.db!.tables["social.post_reactions"]).toMatchObject([{ post_id: POST_SAFE, viewer_profile_id: VIEWER_PROF, kind: "save_recipe" }]);
  });

  it("never leaks any private creator field in preview or save responses", async () => {
    const previewText = await (await adaptGet(POST_SAFE)).text();
    for (const secret of CANARIES) expect(previewText).not.toContain(secret);
    const saveText = await (await adaptPost(POST_SAFE, {
      requestId: "req-privacy-check", rulesToken: JSON.parse(previewText).rulesToken, choices: [{ seq: 0, action: "keep" }, { seq: 1, action: "keep" }],
    })).text();
    for (const secret of CANARIES) expect(saveText).not.toContain(secret);
  });
});
