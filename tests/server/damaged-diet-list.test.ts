/** A damaged list of diet choices is never read as "no diet choices" by recipes, suggestions, the plan or saving. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadSuggestionEvidence } from "@/lib/coach/suggest-policy";
import { HttpError } from "@/lib/server/auth";
import { stubClient } from "@/tests/recipes/_support";
import { ingredient, recipe } from "@/tests/recipes/fixture";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { A, eatsEvidence, worldTables } from "@/tests/helpers/world-fixtures";
import { V3_NEUTRAL, V3_NOW, worldDbV3 } from "./_taste_helpers";

vi.mock("server-only", () => ({}));
const evidence = vi.hoisted(() => ({ stub: true }));
vi.mock("@/lib/coach/suggest-policy", async (orig) => {
  const real = await orig<typeof import("@/lib/coach/suggest-policy")>();
  return { ...real, loadSuggestionEvidence: async (...args: Parameters<typeof real.loadSuggestionEvidence>) =>
    evidence.stub ? eatsEvidence() : real.loadSuggestionEvidence(...args) };
});
vi.mock("@/lib/recipe-catalog/repository", () => ({ getPinnedRecipeRevisions: vi.fn(), searchCatalog: vi.fn(),
  getCatalogRecipe: vi.fn(async () => recipe({ ingredients: [ingredient({ seq: 1, name: "firm tofu", foodDbId: "tofu-firm" })] })) }));
vi.mock("@/lib/server/constraints", async (orig) => ({ ...(await orig<object>()),
  getRuleReviewStatus: vi.fn(async () => ({ required: false })) }));
vi.mock("@/lib/server/recipe-pilot-identity", () => ({ resolvePilotCatalogRevisions: vi.fn(async () => new Map()) }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => stubClient() }));
const { candidateFoods } = await import("@/lib/server/candidate-foods");
const { loadRecipeDetail } = await import("@/lib/server/recipe-candidates");
const { unsupportedPolicyForAccept } = await import("@/lib/server/recipe-plan");
const { mealSnapshotV3 } = await import("@/lib/server/meal-snapshot-v3");
const { profileLine } = await import("@/lib/server/coach-context");

const eligible = async () => ({ eligibleRefIds: [], eligibleFoodIds: [], eligibleCatalogFoodIds: [], excluded: [],
  rulesRevision: 2, preferenceFlags: [] });
const settings = (tables: Record<string, Row[]>, flags: unknown) =>
  (tables.user_settings = (tables.user_settings ?? []).map((r) => (r.user_id === A ? { ...r, diet_prefs: { flags } } : r)));
const code = (run: Promise<unknown>) => run.then(() => "answered", (e) => (e instanceof HttpError ? e.status : String(e)));
const DAMAGED: [string, unknown][] = [["one word", "vegetarian"], ["no list", { vegetarian: true }],
  ["a number", ["vegetarian", 3]], ["an unknown name", ["vegetariann"]]];
const HEALTHY: [string, unknown][] = [["no list", undefined], ["an empty list", []], ["an older name", ["no_nuts"]]];

beforeEach(() => {
  evidence.stub = true; vi.stubEnv("OPEN_WORLD_ENABLED", "1"); vi.stubEnv("OPEN_WORLD_USER_IDS", "*");
  for (const m of ["info", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

const PATHS: [string, (flags: unknown) => Promise<unknown>][] = [
  ["admitted foods", async (flags) => {
    const fake = fakeDb(worldTables({ world: "open" })); settings(fake.tables, flags);
    return code(candidateFoods(fake.client, A, { eligible }));
  }],
  ["recipe", async (flags) => {
    const fake = fakeDb({ user_settings: [{ user_id: A, diet_prefs: null, rev: 1 }] }); settings(fake.tables, flags);
    return code(loadRecipeDetail(fake.client, A, "stew"));
  }],
  // The stored list is read twice here. A list damaged from the start gets the closed answer (known-blocks-stay.test.ts).
  ["open plan, damaged between its two reads", async (flags) => {
    const base = worldDbV3({ world: "open" }) as unknown as { from: (t: string) => unknown };
    const from = base.from.bind(base);
    const own = fakeDb({ user_settings: [{ user_id: A, diet_prefs: { flags } }] }).client;
    base.from = (table: string) => {
      if (table !== "user_settings") return from(table);
      const b = from(table) as Record<string, unknown>, select = b.select as (c: string) => unknown;
      b.select = (columns: string) => columns.includes("diet_prefs") && columns.includes("cuisines")
        ? own.from(table).select(columns) : select(columns);
      return b;
    };
    return code(mealSnapshotV3(base as never, A, V3_NOW, { prior: V3_NEUTRAL }));
  }],
];

describe.each(PATHS)("%s", (_name, ask) => {
  it.each(DAMAGED)("stops on %s", async (_kind, flags) => expect(await ask(flags)).toBe(503));
  it.each(HEALTHY)("answers on %s", async (_kind, flags) => expect(await ask(flags)).toBe("answered"));
});

it.each(DAMAGED)("suggestion evidence is unavailable on %s", async (_kind, flags) => {
  evidence.stub = false;
  const fake = fakeDb({ user_settings: [{ user_id: A, diet_prefs: { flags } }] });
  const item = { foodRefId: "ref-1", catalogFoodRevisionId: null };
  expect(await loadSuggestionEvidence(A, [item], { needsNoCook: false, client: fake.client }))
    .toMatchObject({ status: "unavailable" });
});

it.each(DAMAGED)("a recipe is not saved on %s", async (_kind, flags) => {
  const fake = fakeDb({ user_settings: [{ user_id: A, diet_prefs: { flags } }] });
  expect(await unsupportedPolicyForAccept(fake.client, A)).toContain("food rules");
});

it.each(DAMAGED)("the coach is told the diet choices could not be read on %s", (_kind, flags) => {
  const line = profileLine({ weight_kg: null, activity_level: null, goal: null, diet_prefs: { flags } });
  expect(line).toContain("diet choices could not be read");
  if (Array.isArray(flags) && flags.includes("vegetarian")) expect(line).toContain("prefers: vegetarian");
});
