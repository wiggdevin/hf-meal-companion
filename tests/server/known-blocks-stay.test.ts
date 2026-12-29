/** A diet list or an Avoid lookup that cannot be read never drops a block, or an allergen warning, that could be read. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SuggestionEvidence } from "@/lib/coach/suggest-policy";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { A, eatsEvidence, worldTables } from "@/tests/helpers/world-fixtures";
import { makeQueryBuilder } from "./_helpers";
import { V3_NEUTRAL, V3_NOW, worldDbV3 } from "./_taste_helpers";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ dairy: false, real: false }));
vi.mock("@/lib/coach/suggest-policy", async (orig) => {
  const actual = await orig<typeof import("@/lib/coach/suggest-policy")>();
  return { ...actual, loadSuggestionEvidence: async () => {
    const read = eatsEvidence();
    if (state.dairy) Object.assign(read.byIdentity["ref:ref-chicken"], { allergenTags: ["dairy"] });
    // A damaged diet list, as the real read reports it: unavailable, with the facts still attached.
    return state.real ? { ...read, status: "unavailable" as const, dietUnreadable: true } : read;
  } };
});
const { eligibleFoods, EVIDENCE_UNAVAILABLE } = await import("@/lib/server/eligible-foods");
const { mealSnapshotV3 } = await import("@/lib/server/meal-snapshot-v3");
const { loadShoppingRuleContext } = await import("@/lib/server/shopping-rule-marks");
const { markLoggedActions } = await import("@/lib/coach/log-policy");
const { suggestionItemsVerdict } = await import("@/lib/coach/suggest-verdict");
const { withShoppingRuleMarks } = await import("@/lib/shopping/rule-marks");
const { candidateFoods } = await import("@/lib/server/candidate-foods");
const { readAvoidNames } = await import("@/lib/server/avoid-list");
const { judgePlanFood } = await import("@/lib/coach/plan-item-policy");

const down = () => ({ data: null, error: { message: "down", code: "XX000" } });
type Client = ReturnType<typeof fakeDb>["client"];
/** Fails one table, or only the lookup of the catalog refs that own foods are mapped to. */
function failing(client: Client, broken: "marks" | "mapped") {
  const from = client.from.bind(client);
  (client as unknown as { from: unknown }).from = (table: string) => {
    if (broken === "marks" && table === "food_membership_revisions") return makeQueryBuilder(down, table);
    const builder = from(table);
    if (broken !== "mapped" || table !== "food_refs") return builder;
    const select = builder.select.bind(builder);
    builder.select = ((columns: string) => columns === "id" ? makeQueryBuilder(down, table) : select(columns)) as typeof builder.select;
    return builder;
  };
  return client;
}
const tables = (avoidRaw: boolean, mapped = false) => {
  const t: Record<string, Row[]> = worldTables({ allergens: ["dairy"] });
  if (avoidRaw) {
    t.user_foods.push({ id: "raw", user_id: A, name: "Chicken breast, raw", ...(mapped ? { catalog_food_id: 5 } : {}) });
    t.food_refs.push({ id: "ref-raw", kind: "user", catalog_food_id: null, user_food_id: "raw" });
    t.user_food_prefs.push({ user_id: A, food_ref_id: "ref-raw", status: "avoid" });
  }
  return t;
};
const byRef = (excluded: { refId: string; verdict: string; reason: string }[]) =>
  Object.fromEntries(excluded.map((r) => [r.refId, [r.verdict, r.reason]]));

beforeEach(() => {
  state.dairy = true; state.real = false; vi.stubEnv("OPEN_WORLD_ENABLED", "1"); vi.stubEnv("OPEN_WORLD_USER_IDS", "*");
  for (const m of ["info", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

it("keeps the allergy reason on a food that is also in an avoided family", async () => {
  const alone = byRef((await eligibleFoods(fakeDb(tables(false)).client, A)).excluded)["ref-chicken"];
  expect(alone?.[0]).toBe("blocked");
  expect(byRef((await eligibleFoods(fakeDb(tables(true)).client, A)).excluded)["ref-chicken"]).toEqual(alone);
});

it("keeps the allergy block while the Avoid names cannot all be read, and clears nothing", async () => {
  const found = await eligibleFoods(failing(fakeDb(tables(false)).client, "marks"), A);
  expect([found.eligibleRefIds, found.preferenceFlags]).toEqual([[], undefined]);
  expect(byRef(found.excluded)["ref-chicken"]?.[0]).toBe("blocked");
  expect(byRef(found.excluded)["ref-bread"]).toEqual(["unknown", EVIDENCE_UNAVAILABLE]);
});

describe("when only the lookup of mapped products fails", () => {
  it("changes nothing for eligible foods, which read names only", async () => {
    state.dairy = false;
    const whole = await eligibleFoods(fakeDb(tables(true, true)).client, A);
    const found = await eligibleFoods(failing(fakeDb(tables(true, true)).client, "mapped"), A);
    expect(found).toEqual(whole);
    expect(found.preferenceFlags).toBeDefined();
    expect(byRef(found.excluded)["ref-chicken"]).toEqual(["blocked", "is on your Avoid list."]);
  });
  it("still gives the Avoid names to callers that read names only", async () => {
    await expect(readAvoidNames(failing(fakeDb(tables(true, true)).client, "mapped"), A))
      .resolves.toContain("Chicken breast, raw");
  });
  it("leaves the shopping list its whole Avoid list, which reads names only", async () => {
    const context = await loadShoppingRuleContext(failing(fakeDb(tables(true, true)).client, "mapped"), A, []);
    expect(context.avoid?.said).toContain("Chicken breast, raw");
  });
});

it("answers an open account with a damaged diet list in the closed shape, blocks included", async () => {
  state.real = true;
  const client = worldDbV3({ world: "open", flags: ["vegetarian", "typo"], allergens: ["dairy"] });
  const answer = await mealSnapshotV3(client, A, V3_NOW, { prior: V3_NEUTRAL });
  expect("world" in answer && answer.world === "open").toBe(false);
  const { eligible } = answer as { eligible: Awaited<ReturnType<typeof eligibleFoods>> };
  expect([eligible.eligibleRefIds, eligible.preferenceFlags]).toEqual([[], undefined]);
  expect(eligible.excluded).toContainEqual(expect.objectContaining({ refId: "ref-chicken", verdict: "blocked" }));
});

describe("under a damaged diet list", () => {
  const profile = { ...EMPTY_PROFILE, avoid_allergens: ["dairy"] };
  const unjudged = (preferenceFlags: "vegetarian"[] = ["vegetarian"]): SuggestionEvidence => ({ ...eatsEvidence(), preferenceFlags,
    status: "unavailable", dietUnreadable: true } as SuggestionEvidence);

  it("still names the allergen a food has not been checked for", () => {
    const verdict = suggestionItemsVerdict([{ foodRefId: "ref-bread", catalogFoodRevisionId: null, verdict: "allowed" }],
      unjudged(), profile, false);
    expect(verdict).toEqual({ outcome: "unverified", reason: expect.stringMatching(/dairy/i) });
  });

  it("keeps the allergen marks on a planned food", () => {
    const judged = judgePlanFood({ name: "Bread", foodRefId: "ref-bread", catalogFoodRevisionId: null, verdict: "allowed", marks: [] },
      unjudged(), profile);
    expect(judged).toEqual({ verdict: "unverified", marks: expect.arrayContaining([expect.objectContaining({ facet: "dairy" })]) });
  });

  it("keeps the allergen marks and the label notice on a logged food", async () => {
    const card = await markLoggedActions(A, [{ kind: "log_meal", actionId: "a", items: [{ name: "Bread", foodRefId: "ref-bread",
      catalogFoodRevisionId: null, grams: 100, kcalPer100g: 250, proteinPer100g: 9, carbsPer100g: 45, fatPer100g: 3,
      verdict: "allowed", marks: [] }] } as never], profile, { evidence: unjudged() });
    const [item] = (card.actions[0] as never as { items: { verdict: string; marks: { facet: string }[] }[] }).items;
    expect([item.verdict, item.marks.map((m) => m.facet)]).toEqual(["unverified", expect.arrayContaining(["dairy"])]);
    expect(card.notices).toEqual(expect.arrayContaining(["Not verified: Bread (check the label for dairy).",
      "Not verified: Bread (your vegetarian preference)."]));
  });

  it("keeps a readable choice's block on a shopping line that cannot be read in full", () => {
    const line = (name: string) => {
      let reads = 0;
      return { name, identity: { foodRefId: null, get foodDbId(): string | null {
        if (!reads++) throw new Error("malformed");
        return null;
      } } };
    };
    const read = { status: "ready" as const, preferenceFlags: ["vegetarian" as const], facts: new Map() };
    const [meat, bread] = withShoppingRuleMarks([line("Chicken breast"), line("Bread")] as never,
      { profile: EMPTY_PROFILE, avoid: null, evidence: { status: "unavailable", known: read } });
    expect([meat.ruleMark?.verdict, bread.ruleMark?.verdict]).toEqual(["blocked", "unknown"]);
  });
});

it("admits no bundled food under an avoided name with a comma qualifier", async () => {
  const fake = fakeDb(worldTables({ world: "open" }));
  expect((await candidateFoods(fake.client, A)).admittedUniverseIds).toContain("chicken-thigh-with-skin-roasted");
  fake.tables.food_membership_revisions.push({ user_id: A, name_norm: "chicken thigh, roasted, toasted", status: "avoid", rev: 2 });
  expect((await candidateFoods(fake.client, A)).admittedUniverseIds).not.toContain("chicken-thigh-with-skin-roasted");
});
