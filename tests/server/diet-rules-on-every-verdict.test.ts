/** Confirmed diet rules count wherever a person finds a food: search, barcode, text, photo, label and the coach. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveBarcode } from "@/lib/server/barcode";
import { proposeDraft } from "@/lib/server/capture";
import { getFoodDetail, searchFoods } from "@/lib/server/catalog";
import { barcodeDraft } from "@/lib/server/coach-attachments";
import { fakeClient } from "@/tests/barcode/fake-client";
import { BASE_HIT, BASE_REQ, makeProposeDb, sizedPng } from "@/tests/capture/_helpers";

const [A, B] = ["aaaaaaaa-0000-4000-8000-000000000001", "bbbbbbbb-0000-4000-8000-000000000002"];
const REF = "11111111-1111-4111-8111-111111111111", GTIN = "04006381333931", DAY = "2026-12-01T00:00:00.000Z";
type Diet = Record<string, unknown>[] | "error";
/** Synthetic account A eats no pork. The rule is stored as the diet picker stores it. */
const noPork = (over: Record<string, unknown> = {}) => [{ user_id: A, profile_id: "halal", source: "user_stated", confirmed_at: DAY,
  rules: [{ id: "halal::pork", profileId: "halal", facet: "pork", strength: "never", hardBasis: "religious",
    evidenceStrength: "religious_rule", confirmation: "confirmed", expiresAt: null, ...over }], options: {}, notes: null }];

function db(description: string, diet: Diet, down: readonly string[] = [], customRules: unknown[] = []) {
  const version = { version_label: "v1", is_active: true, imported_at: DAY };
  const text = { food_revision_id: 34, seq: 1, name: description, allergen_tags: [], raw_text: null };
  const settings = { diet_prefs: {}, changed_at: DAY, onboarded_at: DAY };
  const rules = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], custom_rules: customRules };
  return fakeClient({
    catalog_versions: [version], catalog_barcode_lookups: [], catalog_barcodes: [{ gtin14: GTIN, catalog_food_id: 12, source: "off", published_at: DAY }],
    catalog_food_revisions: [{ id: 34, catalog_food_id: 12, description, brand: "Acme", category: null, policy_categories: [], prep_state: null,
      quality_class: "crowd", quality_flags: [], is_active: true, catalog_versions: version, catalog_foods: { source: "off" },
      catalog_food_nutrients: [], catalog_portions: [], catalog_ingredients: [text] }],
    catalog_ingredients: [text], catalog_portions: [], catalog_food_nutrients: [], user_foods: [], user_food_prefs: [],
    food_refs: [{ id: REF, kind: "catalog", catalog_food_id: 12 }], food_allergen_evidence: [], user_allergen_checks: [],
    constraint_profiles: [A, B].map((user_id) => ({ user_id, ...rules })), user_settings: [A, B].map((user_id) => ({ user_id, ...settings })),
    user_dietary_profiles: diet === "error" ? [] : diet,
  }, { get_or_create_food_ref: REF, catalog_search: [{ catalog_food_id: 12, revision_id: 34, description, brand: "Acme", source: "off",
    quality_class: "crowd", quality_flags: [], prep_state: null, score: 0.9, pref_status: null, category: null, policy_categories: [] }],
  }, diet === "error" ? ["user_dietary_profiles"] : down).client;
}
/** What the text, photo and label paths say about one matched food. */
async function captured(description: string, diet: Diet, user: string) {
  const hit = { ...BASE_HIT, description, score: 0.96, prefStatus: null, policyCategories: [] };
  const own = diet === "error" ? diet : diet.filter((row) => row.user_id === user);
  const { client } = makeProposeDb({ dietProfiles: own, constraints: { avoid_allergens: [], conditions: [] },
    ingredientRows: [{ seq: 1, name: description, raw_text: null, allergen_tags: [] }] });
  const draft = await proposeDraft(client, client, user, BASE_REQ, {
    runCapture: (async () => ({ items: [{ label: description, grams: 100, qty: 1, unit: "whole", confidence: 0.9 }], notes: [] })) as never,
    searchFoods: (async () => ({ hits: [hit, { ...hit, catalogFoodId: 8, revisionId: 80, score: 0.5 }], queryClass: "generic", autoResolve: null, catalogVersion: "v1" })) as never,
    adviseRoles: async () => new Map(),
  });
  return draft.items[0].policy;
}
async function coachBarcode(client: ReturnType<typeof db>, user = A) {
  const draft = await barcodeDraft(client, user, { kind: "barcode", gtin14: GTIN, revisionId: "34", foodRefId: REF } as never);
  if (!("status" in draft) || draft.status !== "resolved") throw new Error("no match");
  return draft.match.policy;
}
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

beforeEach(() => { vi.stubEnv("CAPTURE_METHODS", "text,voice,label,photo"); vi.spyOn(console, "warn").mockImplementation(() => {}); });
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

it("goes on blocking what a known rule names while the older diet settings cannot be read", async () => {
  const verdict = async (food: string) => (await getFoodDetail(db(food, noPork(), ["user_settings"]), 12, A)).policy;
  expect(await verdict("Pork sausage")).toMatchObject({ verdict: "blocked", reason: "rule:pork" });
  expect(await verdict("Rice crackers")).toMatchObject({ verdict: "unverified" });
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
