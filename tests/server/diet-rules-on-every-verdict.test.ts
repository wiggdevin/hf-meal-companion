/** Confirmed diet rules count wherever a person finds a food: search, barcode, text, photo, label and the coach. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hydrateFoodSearch } from "@/lib/coach/blocks/hydrate-food-search";
import { loadSuggestionEvidence, suggestionFoodIdentity } from "@/lib/coach/suggest-policy";
import { suggestionPolicyEvidence } from "@/lib/coach/suggest-verdict";
import { evaluatePolicy, resolvePolicyVerdict } from "@/lib/policy/constraints";
import { PREFERENCE_FLAGS } from "@/lib/profile/onboarding-state";
import { resolveBarcode } from "@/lib/server/barcode";
import { proposeDraft } from "@/lib/server/capture";
import { getFoodDetail, searchFoods } from "@/lib/server/catalog";
import { barcodeDraft } from "@/lib/server/coach-attachments";
import { mapCatalogFoodHit } from "@/lib/server/coach";
import { judgeFood, readPolicyProfile } from "@/lib/server/policy-profile";
import { fakeClient } from "@/tests/barcode/fake-client";
import { BASE_HIT, BASE_REQ, makeProposeDb, sizedPng } from "@/tests/capture/_helpers";

const [A, B] = ["aaaaaaaa-0000-4000-8000-000000000001", "bbbbbbbb-0000-4000-8000-000000000002"];
const REF = "11111111-1111-4111-8111-111111111111", GTIN = "04006381333931", DAY = "2026-12-01T00:00:00.000Z";
type Diet = Record<string, unknown>[] | "error";
/** What the settings of synthetic account A hold; account B chose no diet in the setup. */
let dietPrefs: Record<string, unknown> = {};
/** Synthetic account A eats no pork. The rule is stored as the diet picker stores it. */
const noPork = (over: Record<string, unknown> = {}) => [{ user_id: A, profile_id: "halal", source: "user_stated", confirmed_at: DAY,
  rules: [{ id: "halal::pork", profileId: "halal", facet: "pork", strength: "never", hardBasis: "religious",
    evidenceStrength: "religious_rule", confirmation: "confirmed", expiresAt: null, ...over }], options: {}, notes: null }];

function db(description: string, diet: Diet, down: readonly string[] = [], customRules: unknown[] = [], pref?: string) {
  const version = { version_label: "v1", is_active: true, imported_at: DAY };
  const text = { food_revision_id: 34, seq: 1, name: description, allergen_tags: [], raw_text: null };
  const settings = { changed_at: DAY, onboarded_at: DAY }, groups = /beans/i.test(description) ? ["beans"] : [];
  const rules = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], custom_rules: customRules };
  return fakeClient({
    catalog_versions: [version], catalog_barcode_lookups: [], catalog_barcodes: [{ gtin14: GTIN, catalog_food_id: 12, source: "off", published_at: DAY }],
    catalog_food_revisions: [{ id: 34, catalog_food_id: 12, description, brand: "Acme", category: null, policy_categories: groups, prep_state: null,
      quality_class: "crowd", quality_flags: [], is_active: true, catalog_versions: version, catalog_foods: { source: "off" },
      catalog_food_nutrients: [], catalog_portions: [], catalog_ingredients: [text] }],
    catalog_ingredients: [text], catalog_portions: [], catalog_food_nutrients: [], user_foods: [], user_food_prefs: pref ? [{ user_id: A, food_ref_id: REF, status: pref }] : [],
    food_refs: [{ id: REF, kind: "catalog", catalog_food_id: 12 }], food_allergen_evidence: [], user_allergen_checks: [],
    constraint_profiles: [A, B].map((user_id) => ({ user_id, ...rules })), user_settings: [A, B].map((user_id) => ({ user_id, ...settings, diet_prefs: user_id === A ? dietPrefs : {} })),
    user_dietary_profiles: diet === "error" ? [] : diet,
  }, { get_or_create_food_ref: REF, catalog_search: [{ catalog_food_id: 12, revision_id: 34, description, brand: "Acme", source: "off",
    quality_class: "crowd", quality_flags: [], prep_state: null, score: 0.9, pref_status: null, category: null, policy_categories: groups }],
  }, diet === "error" ? ["user_dietary_profiles"] : down).client;
}
/** What the text, photo and label paths say about one matched food. */
async function captured(description: string, diet: Diet, user: string) {
  const hit = { ...BASE_HIT, description, score: 0.96, prefStatus: null, policyCategories: [] };
  const own = diet === "error" ? diet : diet.filter((row) => row.user_id === user);
  const { client } = makeProposeDb({ dietProfiles: own, dietPrefs: user === A ? dietPrefs : {}, constraints: { avoid_allergens: [], conditions: [] },
    ingredientRows: [{ seq: 1, name: description, raw_text: null, allergen_tags: [] }] });
  const draft = await proposeDraft(client, client, user, BASE_REQ, {
    runCapture: (async () => ({ items: [{ label: description, grams: 100, qty: 1, unit: "whole", confidence: 0.9 }], notes: [] })) as never,
    searchFoods: (async () => ({ hits: [hit, { ...hit, catalogFoodId: 8, revisionId: 80, score: 0.5 }], queryClass: "generic", autoResolve: null, catalogVersion: "v1" })) as never,
    adviseRoles: async () => new Map(),
  });
  return draft.items[0].policy;
}
const coachCard = (client: ReturnType<typeof db>, user = A) =>
  barcodeDraft(client, user, { kind: "barcode", gtin14: GTIN, revisionId: "34", foodRefId: REF } as never);
const coachBarcode = async (client: ReturnType<typeof db>, user = A) => (await coachCard(client, user)).draft.match.policy;
const PATHS: [string, (food: string, diet: Diet, user: string) => Promise<{ verdict: string; reason?: string }>][] = [
  ["search", async (food, diet, user) => (await searchFoods(db(food, diet), { q: food }, user)).hits[0].policy],
  ["food details", async (food, diet, user) => (await getFoodDetail(db(food, diet), 12, user)).policy],
  ["barcode", async (food, diet, user) => {
    const client = db(food, diet), res = await resolveBarcode(client, client, user, { gtin: GTIN }, { now: () => new Date(DAY) });
    if (res.status !== "resolved") throw new Error(res.status);
    return res.match.policy;
  }],
  ["capture", captured],
  ["coach barcode", (food, diet, user) => coachBarcode(db(food, diet), user)],
];

beforeEach(() => { dietPrefs = {}; vi.stubEnv("CAPTURE_METHODS", "text,voice,label,photo"); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe.each(PATHS)("confirmed diet rules: %s", (_name, verdictOf) => {
  it("blocks what a rule names and leaves what it cannot tell not verified, for that account only", async () => {
    expect(await verdictOf("Pork sausage", noPork(), A)).toMatchObject({ verdict: "blocked", reason: "rule:pork" });
    expect(await verdictOf("Rice crackers", noPork(), A)).toMatchObject({ verdict: "unverified" });
    for (const free of [verdictOf("Pork sausage", noPork(), B), verdictOf("Pork sausage", noPork({ confirmation: "unconfirmed" }), A),
      verdictOf("Rice crackers", [], A)]) expect(await free).toMatchObject({ verdict: "allowed" });
  });
  it("never says a food fits when the diet rules cannot be read", async () => {
    expect(await verdictOf("Rice crackers", "error", A)).toMatchObject({ verdict: "unverified" });
  });
});

describe.each(PATHS)("diet choices from the setup: %s", (_name, verdictOf) => {
  it.each([["vegetarian", "Pork sausage", "facet:meat"], ["halal", "Pork sausage", "facet:pork"], ["no_eggs", "Boiled eggs", "allergen:egg"]])(
    "%s blocks what the plan blocks, for that account only", async (flag, food, reason) => {
      dietPrefs = { flags: [flag] };
      expect(await verdictOf(food, [], A)).toMatchObject({ verdict: "blocked", reason });
      expect(await verdictOf(food, [], B)).toMatchObject({ verdict: "allowed" });
    });
  it("says not verified where the plan cannot tell", async () => {
    dietPrefs = { flags: ["vegetarian"] };
    expect(await verdictOf("Lasagna", [], A)).toMatchObject({ verdict: "unverified" });
  });
  it.each([["one word", "vegetarian"], ["null", null], ["no list", { vegetarian: true }], ["a number", ["vegetarian", 3]], ["an unknown word", ["vegetarian", "vegetariann"]],
    ["only an unknown word", ["vegetariann"]]])("never says a food fits when the stored choices are damaged: %s", async (_kind, flags) => {
    dietPrefs = { flags };
    expect(await verdictOf("Rice crackers", [], A)).toMatchObject({ verdict: "unverified" });
    if (Array.isArray(flags) && flags.length > 1) expect(await verdictOf("Pork sausage", [], A)).toMatchObject({ verdict: "blocked", reason: "facet:meat" });
  });
  it("reads an account without choices, and an older name of a choice", async () => {
    for (const none of [null, {}, { water: { unit: "ml" } }, { flags: [] }]) {
      dietPrefs = none as never;
      expect(await verdictOf("Rice crackers", [], A), JSON.stringify(none)).toMatchObject({ verdict: "allowed" });
    }
    for (const food of ["Peanuts", "Rice crackers"]) {
      dietPrefs = { flags: ["no_nuts"] };
      const older = await verdictOf(food, [], A);
      dietPrefs = { flags: ["no_peanuts"] };
      expect(older, food).toEqual(await verdictOf(food, [], A));
      expect(older).toMatchObject(food === "Peanuts" ? { verdict: "blocked", reason: "allergen:peanut" } : { verdict: "unverified" });
    }
  });
  it("goes on blocking by a choice while the confirmed diet rules cannot be read", async () => {
    dietPrefs = { flags: ["vegetarian"] };
    expect(await verdictOf("Pork sausage", "error", A)).toMatchObject({ verdict: "blocked", reason: "facet:meat" });
  });
});

it.each(PREFERENCE_FLAGS)("%s gives a found food the verdict that the plan gives it", async (flag) => {
  dietPrefs = { flags: [flag] };
  const seen: string[] = [];
  for (const food of ["Pork sausage", "Beef stew", "Salmon", "Shrimp", "Boiled eggs", "Tofu", "Peanuts", "Black beans", "Wine vinegar", "Rice crackers"]) {
    const client = db(food, []), item = { foodRefId: REF, catalogFoodRevisionId: 34 };
    const [profile, evidence] = await Promise.all([readPolicyProfile(client, A, new Date(DAY)), loadSuggestionEvidence(A, [item], { needsNoCook: false, client })]);
    expect(evidence).toMatchObject({ status: "ready", preferenceFlags: [flag] });
    const plan = evaluatePolicy(profile.profile, suggestionPolicyEvidence(REF, evidence.byIdentity[suggestionFoodIdentity(item)], evidence.preferenceFlags, profile.profile));
    for (const found of [(await getFoodDetail(client, 12, A)).policy, (await searchFoods(client, { q: food }, A)).hits[0].policy, await coachBarcode(client)]) {
      expect(found, food).toMatchObject({ verdict: plan.verdict, ...(plan.reason ? { reason: plan.reason } : {}) });
    }
    seen[seen.length] = plan.verdict;
  }
  expect(seen).toContain("blocked");
});

it("a diet choice never clears a food that another rule leaves not verified", () => {
  const profile = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: ["pork"] };
  const rice = { foodRefId: REF, foodName: "Rice, white, cooked", allergenTags: [], category: null, rowRead: true as const, onEatsList: false, onAvoidList: false };
  expect(judgeFood(profile, rice)).toMatchObject({ verdict: "unverified" });
  expect(judgeFood({ ...profile, preferenceFlags: ["no_pork"] }, rice)).toMatchObject({ verdict: "unverified" });
});

it("the coach's search card asks before it logs a food that a diet choice blocks", async () => {
  dietPrefs = { flags: ["vegetarian"] };
  const card = async (food: string, user: string) => {
    const client = db(food, []), [found, detail, { profile }] = await Promise.all([searchFoods(client, { q: food }, user), getFoodDetail(client, 12, user), readPolicyProfile(client, user, new Date(DAY))]);
    return hydrateFoodSearch("s", { query: food, intent: "browse" }, [mapCatalogFoodHit(found.hits[0], detail, REF)], profile)?.results[0].blocked;
  };
  expect([await card("Pork sausage", A), await card("Pork sausage", B), await card("Rice crackers", A)]).toEqual([true, false, false]);
});

it("a captured food of a group that a diet choice bans is blocked, also when only a doubtful match names the group", async () => {
  dietPrefs = { flags: ["low_fodmap"] };
  const { client } = makeProposeDb({ dietPrefs, constraints: { avoid_allergens: [], conditions: [] } });
  const hit = { ...BASE_HIT, description: "Hummus", score: 0.4, prefStatus: null, policyCategories: ["beans"] };
  const draft = await proposeDraft(client, client, A, BASE_REQ, {
    runCapture: (async () => ({ items: [{ label: "hummus", grams: 100, qty: 1, unit: "whole", confidence: 0.9 }], notes: [] })) as never,
    searchFoods: (async () => ({ hits: [hit], queryClass: "generic", autoResolve: null, catalogVersion: "v1" })) as never, adviseRoles: async () => new Map(),
  });
  expect(draft.items[0].policy).toMatchObject({ verdict: "blocked" });
});

it("the coach still lets a person log a product that only a choice from the setup blocks", async () => {
  dietPrefs = { flags: ["vegetarian", "no_eggs"] };
  const card = async (food: string, diet: Diet = [], own: unknown[] = [], pref?: string) => {
    const client = db(food, diet, [], own, pref), { draft, policy } = await coachCard(client);
    return [draft.match.policy.verdict, policy];
  };
  expect(await card("Pork sausage")).toEqual(["blocked", { blocked: false }]);
  expect(await card("Boiled eggs")).toEqual(["blocked", { blocked: false }]);
  // Every other rule stops the card as before, also next to such a choice.
  expect(await card("Pork sausage", noPork())).toEqual(["blocked", { blocked: true, reason: "rule:pork", blockedItemIds: [REF] }]);
  expect(await card("Pork sausage", [], [], "avoid")).toEqual(["blocked", { blocked: true, reason: "avoid_list", blockedItemIds: [REF] }]);
  expect(await card("Pork sausage", [], [{ id: REF, kind: "ingredient", text: "pork" }]))
    .toEqual(["blocked", { blocked: true, reason: "rule:custom_ingredient:pork", blockedItemIds: [REF] }]);
});

it("sends an installed app at most 40 marks, and the verdict still follows from them", () => {
  const own = (texts: string[]) => texts.map((text, i) => ({ id: `11111111-1111-4111-8111-1111111111${10 + i}`, kind: "ingredient" as const, text }));
  const food = { foodRefId: REF, foodName: "Rice crackers", allergenTags: [], category: null, rowRead: true as const, onEatsList: false, onAvoidList: false };
  const spices = Array.from({ length: 29 }, (_, i) => `spice ${i}`), chosen = { preferenceFlags: [...PREFERENCE_FLAGS] };
  // Twenty confirmed rules of the diet picker, for an account that chose nothing in the setup.
  const confirmed = { profileRules: { asOf: new Date(DAY), items: Array.from({ length: 20 }, (_, i) => ({ ...noPork()[0].rules[0], facet: `contains_ingredient:herb ${i}` })) } as never };
  for (const [last, verdict] of [["spice 29", "unverified"], ["rice", "blocked"]]) for (const more of [chosen, confirmed]) {
    const rules = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], custom_rules: own([...spices, last]), ...more };
    const all = evaluatePolicy(rules, { ...food, ...(more === chosen ? chosen : {}) }), sent = judgeFood(rules, food);
    expect(all.marks!.length).toBeGreaterThan(40);
    expect(sent.marks).toHaveLength(40);
    expect([sent.verdict, sent.reason]).toEqual([verdict, all.reason]);
    expect(resolvePolicyVerdict(sent.marks!)).toEqual(resolvePolicyVerdict(all.marks!));
    if (verdict === "blocked") expect(sent.marks![0]).toMatchObject({ facet: "custom_ingredient:rice", outcome: "present" });
  }
});

it("the coach can answer for many own rules together with many diet choices", async () => {
  dietPrefs = { flags: ["vegan", "halal", "no_eggs", "no_soy", "low_fodmap"] };
  const own = Array.from({ length: 30 }, (_, i) => ({ id: `11111111-1111-4111-8111-1111111111${10 + i}`, kind: "ingredient", text: `spice ${i}` }));
  expect(await coachBarcode(db("Rice crackers", [], [], own))).toMatchObject({ verdict: "unverified" });
});

it("goes on blocking what a known rule names while the older diet settings cannot be read", async () => {
  const verdict = async (food: string) => (await getFoodDetail(db(food, noPork(), ["user_settings"]), 12, A)).policy;
  expect(await verdict("Pork sausage")).toMatchObject({ verdict: "blocked", reason: "rule:pork" });
  expect(await verdict("Rice crackers")).toMatchObject({ verdict: "unverified" });
});

it("a scan never says a food fits when the Avoid list cannot be read", async () => {
  const scan = async (food: string, down: string[]) => {
    const client = db(food, noPork(), down), res = await resolveBarcode(client, client, food === "Oats" ? B : A, { gtin: GTIN }, { now: () => new Date(DAY) });
    return res.status === "resolved" ? res.match.policy.verdict : res.status;
  };
  expect([await scan("Oats", []), await scan("Oats", ["user_food_prefs"]), await scan("Pork sausage", ["user_food_prefs"])])
    .toEqual(["allowed", "unverified", "blocked"]);
});

it("a capture hands its food rules to every search, which reads none of its own", async () => {
  const { client } = makeProposeDb({ constraints: { avoid_allergens: [], conditions: [] } }), catalog = db("Rice crackers", noPork());
  const reads = vi.spyOn(catalog as unknown as { from: (table: string) => unknown }, "from");
  const draft = await proposeDraft(client, client, A, BASE_REQ, {
    runCapture: (async () => ({ items: Array.from({ length: 5 }, (_, i) => ({ label: `food ${i}`, grams: 100, qty: 1, unit: "whole", confidence: 0.9 })), notes: [] })) as never,
    searchFoods: ((_client: unknown, ...rest: [never, string, never]) => searchFoods(catalog, ...rest)) as never,
    adviseRoles: async () => new Map(),
  });
  expect(draft.items).toHaveLength(5);
  expect(reads).toHaveBeenCalledWith("catalog_ingredients");
  expect(reads).not.toHaveBeenCalledWith("user_dietary_profiles");
});

it("the coach can answer for a rule with a long name, next to an ingredient rule of the person's own", async () => {
  const facet = `contains_ingredient:${"cough syrup, mouthwash and vinegar made with alcohol ".repeat(3)}`.slice(0, 160);
  const own = [{ id: REF, kind: "ingredient", text: "cilantro" }];
  expect(await coachBarcode(db("Rice crackers", noPork({ facet }), [], own))).toMatchObject({ verdict: "unverified" });
  expect(await coachBarcode(db("Rice with mouthwash", noPork({ facet }), [], own))).toMatchObject({ verdict: "blocked" });
});

it("a scanned label warns about tuna when pregnancy is a confirmed diet profile", async () => {
  const label = { name: "Tuna salad", servingGrams: 100, per100g: {}, ingredientsText: "Tuna, water, salt." };
  const scan = async (dietProfiles: unknown[]) => {
    const { client } = makeProposeDb({ dietProfiles, constraints: { avoid_allergens: [], conditions: [] },
      mediaObject: { path: "x", user_id: A, deleted_at: null } });
    return proposeDraft(client, client, A, { method: "label", localDate: "2026-12-01", tz: "UTC", slot: "meal-1", mediaPath: `media/${A}/x.png` } as never, {
      runCapture: (async () => label) as never, adviseRoles: async () => new Map(), fetchOwnedObject: (async () => ({ bytes: sizedPng(10, 10), mimeType: "image/png" })) as never,
      searchFoods: (async () => ({ hits: [], queryClass: "generic", autoResolve: null, catalogVersion: "v1" })) as never,
    });
  };
  const [pregnant, other] = [await scan([{ ...noPork()[0], profile_id: "pregnancy", rules: [] }]), await scan([])];
  expect([pregnant, other].map((d) => d.labelFood?.allergenWarnings?.map((w) => w.allergen))).toEqual([["tuna_mercury"], undefined]);
});
