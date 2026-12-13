/**
 * The Undo the SERVER runs, through its real route, against an in-memory stand-in for the caller's
 * client: a skip undone at once, and the name lookup of the rules check. The records
 * are legacy skip records, whose `inverse` jados-skip-undo.test.ts proves a real skip's token holds.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NOT_FAVORED, PORK, stored, storedRecipe } from "./fixtures/skip-undo-meals";

vi.mock("@/lib/server/auth", async (original) => ({
  ...(await original<typeof import("@/lib/server/auth")>()), requireUser: vi.fn(),
}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/lib/capabilities", async (original) => ({
  ...(await original<typeof import("@/lib/capabilities")>()), coachEnabled: () => true,
}));
/** What the food search answers for a name, best first, and the allergens each food lists. */
const hits: Record<string, string[]> = {};
const listed: Record<string, string[]> = {};
let flags: string[] = [];
vi.mock("@/lib/server/catalog", () => ({ searchFoods: async (_client: unknown, { q }: { q: string }) =>
  ({ hits: (hits[q] ?? []).map((catalogFoodId) => ({ catalogFoodId, description: catalogFoodId })) }) }));
vi.mock("@/lib/coach/suggest-policy", async (original) => ({
  ...(await original<typeof import("@/lib/coach/suggest-policy")>()),
  loadSuggestionEvidence: async (_userId: string, items: { foodRefId: string }[]) => ({ status: "ready",
    preferenceFlags: flags, byIdentity: Object.fromEntries(items.map(({ foodRefId }) => [`ref:${foodRefId}`, {
      allergenTags: listed[foodRefId] ?? [], checkedAllergens: [], ingredientsText: null,
      allergenEvidence: { peanut: { level: "not_listed", labelComplete: true } }, foodName: foodRefId, foodBrand: null,
      packaged: false, policyCategories: [], facets: {}, noCook: null, onEatsList: false, onAvoidList: false,
      role: null }])) }),
}));

const { requireUser } = await import("@/lib/server/auth");
const { POST: undoRoute } = await import("@/app/api/coach/undo/[id]/route");

const A = "aaaaaaaa-0000-4000-8000-00000000000a";
const ID = "00000000-0000-4000-8000-000000000001";
type Row = Record<string, unknown>;
let db: Record<string, Row[]>;
const rpc = vi.fn(async () => ({ data: { status: "undone", undone_at: "2026-10-12T12:00:00Z" }, error: null }));

/** The session client: every read is scoped to the account, as row security scopes it. */
function from(table: string) {
  const filters: ((row: Row) => boolean)[] = [(row) => row.user_id === A];
  const rows = () => (db[table] ?? []).filter((row) => filters.every((keep) => keep(row)));
  const where = (keep: (row: Row) => boolean) => { filters.push(keep); return chain; };
  const chain: Record<string, unknown> = {
    select: () => chain, or: () => chain, order: () => chain, limit: () => chain, range: () => chain,
    eq: (col: string, val: unknown) => where((row) => row[col] === val),
    in: (col: string, vals: unknown[]) => where((row) => vals.includes(row[col])),
    is: (col: string, val: unknown) => where((row) => (row[col] ?? null) === val),
    ilike: (col: string, val: string) => where((row) => String(row[col]).toLowerCase() === val.toLowerCase()),
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve),
  };
  return chain;
}

const line = (name: string) => ({ name, qty: 50, unit: "g" });
const shows = (...names: string[]) => ({ baseMealId: null, components: names.map(line) });

/** The server Undo of a skip of `previous`: "undone", or the words the person reads. */
async function undoSkip(previous: unknown): Promise<string> {
  db.coach_action_undos = [{ id: ID, user_id: A, thread_id: null, message_id: null, action_id: "act-1",
    kind: "skip_slot", expected_rev: null, created_at: "2026-10-12T10:00:00Z", undone_at: null,
    expires_at: "2999-01-01T00:00:00Z", record_mode: "legacy", source_check: "match",
    inverse: { date: "2026-10-12", slot: "meal-1", previous,
      applied: { baseMealId: null, components: [], cleared: true } } }];
  const res = await undoRoute(new Request(`http://local/api/coach/undo/${ID}`, { method: "POST", body: "{}",
    headers: { "content-type": "application/json" } }), { params: Promise.resolve({ id: ID }) });
  expect(rpc).toHaveBeenCalledTimes(res.status === 200 ? 1 : 0);
  return res.status === 200 ? "undone" : String(((await res.json()) as Row).message);
}

beforeEach(() => {
  rpc.mockClear();
  flags = [];
  for (const map of [hits, listed]) for (const key of Object.keys(map)) delete map[key];
  const known = [NOT_FAVORED, PORK, "Crunchy bar", "Rice bar"];
  for (const name of known) hits[name] = [name];
  listed["Crunchy bar"] = ["peanut"];
  db = { food_refs: known.map((name) => ({ user_id: A, id: name, kind: "catalog", catalog_food_id: name })) };
  vi.mocked(requireUser).mockResolvedValue({ userId: A, client: { from, rpc } } as never);
});

describe("server Undo: no rules, no allergy, no diet flag", () => {
  it("a typed food no catalog knows comes back", async () => { expect(await undoSkip(stored["typed food"])).toBe("undone"); });
  it("a food that is not Favored comes back", async () => { expect(await undoSkip(stored["not Favored"])).toBe("undone"); });
  it("an accepted recipe comes back", async () => { expect(await undoSkip(stored["accepted recipe"])).toBe("undone"); });
  it("a generated meal comes back", async () => { expect(await undoSkip(stored.generated)).toBe("undone"); });
  it("a recipe stored on the day comes back", async () => { expect(await undoSkip(storedRecipe)).toBe("undone"); });
});

describe("server Undo: a no_pork flag, one test per outcome", () => {
  beforeEach(() => { flags = ["no_pork"]; });
  // With any rule on, a food the catalog cannot find is refused, also when nothing changed.
  it.fails("JG-016: a typed food comes back", async () => { expect(await undoSkip(stored["typed food"])).toBe("undone"); });
  it("a generated meal comes back", async () => { expect(await undoSkip(stored.generated)).toBe("undone"); });
  it("pork stays away", async () => { expect(await undoSkip(stored.pork)).toContain(PORK); });
});

describe("server Undo: which food a name stands for", () => {
  const allergic = () => { db.constraint_profiles = [{ user_id: A, rev: 1, avoid_allergens: ["peanut"],
    banned_categories: [], avoid_food_ref_ids: [], custom_rules: [], conditions: [], notes: null }]; };
  it("control: the bar with peanuts stays away when the search finds it first", async () => {
    allergic();
    expect(await undoSkip(shows("Crunchy bar"))).toContain("Crunchy bar");
  });
  // A catalog food of exactly the line's name is judged, wherever the search puts it.
  it("JG-019: a bar with peanuts stays away when another food is found first", async () => {
    allergic();
    hits["Crunchy bar"] = ["Rice bar", "Crunchy bar"];
    expect(await undoSkip(shows("Crunchy bar"))).toContain("Crunchy bar");
  });
  // An own food of the name is judged, and the catalog's too.
  it("JG-019: a bar with peanuts stays away when an own food has its name", async () => {
    allergic();
    db.user_foods = [{ user_id: A, id: "mine", name: "Crunchy bar", deleted_at: null }];
    db.food_refs.push({ user_id: A, id: "My rice bar", kind: "user", user_food_id: "mine" });
    expect(await undoSkip(shows("Crunchy bar"))).toContain("Crunchy bar");
  });
  // Avoid is asked about the recipe's ingredients, not only its title.
  it("JG-019: a recipe with an avoided ingredient stays away", async () => {
    db.food_membership_revisions = [{ user_id: A, name_norm: "peanuts, raw", status: "avoid" }];
    expect(await undoSkip({ ...storedRecipe, ruleIngredients: ["Spinach, raw", "Peanuts, raw"] }))
      .not.toBe("undone");
  });
  it("a recipe with no avoided ingredient comes back; one nobody can look into does not", async () => {
    db.food_membership_revisions = [{ user_id: A, name_norm: "peanuts, raw", status: "avoid" }];
    expect(await undoSkip({ ...storedRecipe, ruleIngredients: ["Spinach, raw"] })).toBe("undone");
    rpc.mockClear();
    expect(await undoSkip(storedRecipe)).toContain("can’t check Green bowl");
  });
  it("an own food is not held for another food the search finds", async () => {
    allergic();
    db.user_foods = [{ user_id: A, id: "mine", name: "Rice bar", deleted_at: null }];
    db.food_refs.push({ user_id: A, id: "My rice bar", kind: "user", user_food_id: "mine" });
    hits["Rice bar"] = ["Crunchy bar"];
    expect(await undoSkip(shows("Rice bar"))).toBe("undone");
  });
  it("control: the same avoided food as a line of its own stays away", async () => {
    db.food_membership_revisions = [{ user_id: A, name_norm: "peanuts, raw", status: "avoid" }];
    expect(await undoSkip(shows("Peanuts, raw"))).toContain("Peanuts, raw");
  });
});

