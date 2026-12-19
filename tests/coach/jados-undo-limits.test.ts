// Server Undo route through real POST /api/coach/undo/[id] and fakeDb (JG-016, JG-019).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NOT_FAVORED, PORK, stored, storedRecipe } from "./fixtures/skip-undo-meals";
import { fakeDb, type Row } from "./_w4c2_db";

const [hits, listed] = [{} as Record<string, string[]>, {} as Record<string, string[]>];
let flags: string[] = [];
vi.mock("@/lib/server/auth", async (o) => ({ ...(await o<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/lib/capabilities", async (o) => ({ ...(await o<typeof import("@/lib/capabilities")>()), coachEnabled: () => true }));
vi.mock("@/lib/server/catalog", () => ({ searchFoods: async (_c: unknown, { q, limit }: { q: string; limit: number }) =>
  ({ hits: (hits[q] ?? []).slice(0, limit).map((catalogFoodId) => ({ catalogFoodId, description: catalogFoodId })) }) }));
vi.mock("@/lib/coach/suggest-policy", async (o) => ({
  ...(await o<typeof import("@/lib/coach/suggest-policy")>()),
  loadSuggestionEvidence: async (_u: string, items: { foodRefId: string }[]) => ({ status: "ready", preferenceFlags: flags,
    byIdentity: Object.fromEntries(items.map(({ foodRefId }) => [`ref:${foodRefId}`, {
      allergenTags: listed[foodRefId] ?? [], checkedAllergens: [], ingredientsText: null,
      allergenEvidence: { peanut: { level: "not_listed", labelComplete: true } }, foodName: foodRefId,
      foodBrand: null, packaged: false, policyCategories: [], facets: {}, noCook: null,
      onEatsList: false, onAvoidList: false, role: null }])) }),
}));
const { requireUser } = await import("@/lib/server/auth");
const { POST: undoRoute } = await import("@/app/api/coach/undo/[id]/route");

const [A, ID, MAX_ROWS] = ["aaaaaaaa-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-000000000001", 1000];
let failing: { table: string; from: number } | null = null;
let store: Record<string, Row[]>;
const rpc = vi.fn(async () => ({ data: { status: "undone", undone_at: "2026-10-12T12:00:00Z" }, error: null }));
const catalogFood = (id: string, description: string, refId = id) => {
  store.catalog_food_revisions.push({ id: `rev-${id}`, catalog_food_id: id, description, is_active: true });
  store.food_refs.push({ user_id: A, id: refId, kind: "catalog", catalog_food_id: id });
};
const shows = (...names: string[]) => ({ baseMealId: null, components: names.map((name) => ({ name, qty: 50, unit: "g" })) });
const undoSkip = async (previous: unknown) => {
  store.coach_action_undos = [{ id: ID, user_id: A, thread_id: null, message_id: null, action_id: "act-1",
    kind: "skip_slot", expected_rev: null, created_at: "2026-10-12T10:00:00Z", undone_at: null,
    expires_at: "2999-01-01T00:00:00Z", record_mode: "legacy", source_check: "match",
    inverse: { date: "2026-10-12", slot: "meal-1", previous, applied: { baseMealId: null, components: [], cleared: true } } }];
  const res = await undoRoute(new Request(`http://local/api/coach/undo/${ID}`, { method: "POST", body: "{}",
    headers: { "content-type": "application/json" } }), { params: Promise.resolve({ id: ID }) });
  expect(rpc).toHaveBeenCalledTimes(res.status === 200 ? 1 : 0);
  return res.status === 200 ? "undone" : String(((await res.json()) as Row).message);
};

beforeEach(() => {
  rpc.mockClear(); flags = []; failing = null;
  for (const m of [hits, listed]) for (const k of Object.keys(m)) delete m[k];
  const known = [NOT_FAVORED, PORK, "Crunchy bar", "Rice bar"];
  for (const n of known) hits[n] = [n];
  listed["Crunchy bar"] = ["peanut"];
  const db = fakeDb({ scopeUser: A, maxRows: MAX_ROWS, filterAll: true, rpc,
    fail: (t, offset) => failing?.table === t && offset >= failing.from,
    tables: { food_refs: [], catalog_food_revisions: [] } });
  store = db.store;
  for (const n of known) catalogFood(n, n);
  vi.mocked(requireUser).mockResolvedValue({ userId: A, client: db.client });
});

describe("server Undo: no rules", () => {
  it.each([
    ["typed food", stored["typed food"]], ["not Favored", stored["not Favored"]],
    ["accepted recipe", stored["accepted recipe"]], ["generated", stored.generated], ["stored recipe", storedRecipe],
  ])("%s comes back", async (_label, prev) => expect(await undoSkip(prev)).toBe("undone"));
});

describe("server Undo: no_pork flag", () => {
  beforeEach(() => { flags = ["no_pork"]; });
  it.fails("JG-016: a typed food comes back", async () => { expect(await undoSkip(stored["typed food"])).toBe("undone"); });
  it("keeps generated meal and blocks pork", async () => {
    expect(await undoSkip(stored.generated)).toBe("undone");
    rpc.mockClear();
    expect(await undoSkip(stored.pork)).toContain(PORK);
  });
});

describe("server Undo: food identity and Avoid", () => {
  const allergic = () => { store.constraint_profiles = [{ user_id: A, rev: 1, avoid_allergens: ["peanut"],
    banned_categories: [], avoid_food_ref_ids: [], custom_rules: [], conditions: [], notes: null }]; };
  const manyNamed = (name: string, count: number) => {
    store.food_refs = []; store.catalog_food_revisions = [];
    const ids = Array.from({ length: count }, (_, i) => `twin-${i}`);
    ids.forEach((id) => catalogFood(id, name)); hits[name] = ids; listed[ids.at(-1)!] = ["peanut"];
  };
  const ownFood = (name: string) => {
    store.user_foods = [{ user_id: A, id: "mine", name, deleted_at: null }];
    store.food_refs.push({ user_id: A, id: `My ${name}`, kind: "user", user_food_id: "mine" });
  };
  it("JG-019: catches peanuts regardless of search rank or paging", async () => {
    allergic();
    expect(await undoSkip(shows("Crunchy bar"))).toContain("Crunchy bar");
    rpc.mockClear(); hits["Crunchy bar"] = ["Rice bar", "Crunchy bar"];
    expect(await undoSkip(shows("Crunchy bar"))).toContain("Crunchy bar");
    for (const count of [26, MAX_ROWS + 1]) {
      rpc.mockClear(); manyNamed("Oat bar", count);
      expect(await undoSkip(shows("Oat bar"))).toBe("Oat bar goes against your food rules now, so Undo left that meal alone.");
    }
  });
  it.each([["catalog_food_revisions", 0], ["catalog_food_revisions", MAX_ROWS], ["food_refs", 0], ["user_foods", 0]])(
    "JG-019: refuses when %s fails from row %i", async (table, from) => {
      allergic(); manyNamed("Oat bar", MAX_ROWS + 1); listed[`twin-${MAX_ROWS}`] = []; ownFood("Oat bar");
      failing = { table, from };
      expect(await undoSkip(shows("Oat bar"))).toBe("Could not check your food rules. Try again.");
    });
  it("JG-019: failed second page refuses accounts with no rules; escapes % _ \\; ignores inactive rev", async () => {
    manyNamed("Oat bar", MAX_ROWS + 1);
    expect(await undoSkip(shows("Oat bar"))).toBe("undone"); rpc.mockClear();
    failing = { table: "catalog_food_revisions", from: MAX_ROWS };
    expect(await undoSkip(shows("Oat bar"))).toBe("Could not check your food rules. Try again.");
    expect(rpc).not.toHaveBeenCalled();

    failing = null; allergic();
    for (const [name, near] of [["100% bar", "100 oat bar"], ["Bar_one", "Bar-one"], ["Bar\\one", "Barone"]]) {
      catalogFood(name, name); catalogFood(near, near); listed[near] = ["peanut"];
      expect(await undoSkip(shows(name))).toBe("undone"); rpc.mockClear();
      listed[name] = ["peanut"]; expect(await undoSkip(shows(name))).toContain(`${name} goes against`); rpc.mockClear();
    }
    store.catalog_food_revisions.push({ id: "old", catalog_food_id: "Crunchy bar", description: "Rice bar", is_active: false });
    catalogFood("Rice bar", "Rice bar");
    expect(await undoSkip(shows("Rice bar"))).toBe("undone");
  });
  it("JG-019: checks own food alongside catalog and avoids blaming another search hit", async () => {
    allergic(); ownFood("Crunchy bar");
    expect(await undoSkip(shows("Crunchy bar"))).toContain("Crunchy bar");
    rpc.mockClear(); ownFood("Rice bar"); hits["Rice bar"] = ["Crunchy bar"];
    expect(await undoSkip(shows("Rice bar"))).toBe("undone");
  });
  it("JG-019: checks recipe ingredients and avoided lines", async () => {
    store.food_membership_revisions = [{ user_id: A, name_norm: "peanuts, raw", status: "avoid" }];
    expect(await undoSkip({ ...storedRecipe, ruleIngredients: ["Spinach, raw", "Peanuts, raw"] })).not.toBe("undone");
    expect(await undoSkip({ ...storedRecipe, ruleIngredients: ["Spinach, raw"] })).toBe("undone");
    rpc.mockClear(); expect(await undoSkip(storedRecipe)).toContain("can’t check Green bowl");
    expect(await undoSkip(shows("Peanuts, raw"))).toContain("Peanuts, raw");
  });
});
