import { beforeEach, expect, it, vi } from "vitest";
import { freshness } from "@/lib/foods/world/freshness";
import { HttpError } from "@/lib/server/auth";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { A, eatsEvidence, worldTables, type WorldOptions } from "@/tests/helpers/world-fixtures";
import { makeQueryBuilder } from "./_helpers";
const evidence = vi.hoisted(() => ({ answer: null as unknown }));
vi.mock("@/lib/coach/suggest-policy", async (orig) => ({
  ...(await orig<typeof import("@/lib/coach/suggest-policy")>()), loadSuggestionEvidence: async () => evidence.answer,
}));
const [{ candidateFoods }, { eligibleFoods }] = await Promise.all([
  import("@/lib/server/candidate-foods"), import("@/lib/server/eligible-foods"),
]);
beforeEach(() => {
  evidence.answer = eatsEvidence(); vi.stubEnv("OPEN_WORLD_ENABLED", "1"); vi.stubEnv("OPEN_WORLD_USER_IDS", "*");
});
const db = (options: WorldOptions = {}, failing: string[] = []) => {
  const fake = fakeDb(worldTables(options));
  const from = fake.client.from.bind(fake.client);
  (fake.client as unknown as { from: unknown }).from = (t: string) => failing.includes(t)
    ? makeQueryBuilder(() => ({ data: null, error: { message: `${t} is unavailable`, code: "XX000" } }), t) : from(t);
  return fake;
};
const addRef = (fake: ReturnType<typeof db>, id: string, food: Row | null = null, catId: number | null = null) =>
  fake.tables.food_refs.push({ id, kind: food ? "user" : "catalog", catalog_food_id: catId,
    user_food_id: food ? (food.id as string) : null, user_foods: food });
const code = (run: Promise<unknown>) => run.then(() => "admitted",
  (e) => (e instanceof HttpError ? `${e.status} ${e.code}` : String(e)));
const eligibleOnly = (eligibleRefIds: string[], eligibleCatalogFoodIds: number[] = []) => async () => ({
  eligibleRefIds, eligibleFoodIds: [], eligibleCatalogFoodIds, excluded: [], rulesRevision: 2, preferenceFlags: [],
});
it("closed world admits verified Eats only, stamped with token", async () => {
  expect(await candidateFoods(db().client, A)).toMatchObject({
    world: "closed", token: { rulesVersion: 5, evidenceVersion: 2 },
    admittedRefIds: ["ref-bread", "ref-chicken"], admittedUniverseIds: [],
  });
});
it("open world adds universe items passing rules, less every Avoid family", async () => {
  const res = await candidateFoods(db({ world: "open", allergens: ["gluten"] }).client, A);
  expect(res.admittedRefIds).toEqual(["ref-chicken"]);
  expect(res.admittedUniverseIds).toContain("chicken-breast-roasted");
  for (const id of ["whole-wheat-bread", "white-bread", "rye-bread"]) expect(res.admittedUniverseIds).not.toContain(id);
  for (const id of ["white-rice-cooked", "brown-rice-cooked", "basmati-rice-cooked", "salmon-wild-sockeye-cooked"]) {
    expect(res.admittedUniverseIds).not.toContain(id);
    expect(res.excluded).toContainEqual({ id, verdict: "blocked", reason: "avoid_family" });
  }
});
it("never admits a verified ref with missing name, foreign owner, or unusable nutrition", async () => {
  const fake = db();
  const macros = { protein: 9, carbohydrate: 9, fat_total: 9 };
  const extra = [
    ["no-macros", A, "Mystery bar", { protein: 5 }],
    ["zero", A, "Water", { protein: 0, carbohydrate: 0, fat_total: 0 }],
    ["theirs", "someone-else", "Their food", macros], ["unnamed", A, null, macros],
  ].map(([id, user_id, name, per_100g]) => ({ id, user_id, name, per_100g }));
  fake.tables.user_foods.push(...extra);
  for (const f of extra) addRef(fake, `ref-${f.id}`, f);
  addRef(fake, "ref-catalog-gone", null, 999);
  const refs = ["ref-chicken", ...extra.map((f) => `ref-${f.id}`), "ref-catalog-gone", "ref-missing"];
  const res = await candidateFoods(fake.client, A, { eligible: eligibleOnly(refs) });
  expect(res.admittedRefIds).toEqual(["ref-chicken"]);
  expect(Object.fromEntries(res.excluded.map((r) => [r.id, r.reason]))).toEqual({
    "ref-no-macros": "nutrition_unknown", "ref-zero": "nutrition_unknown", "ref-theirs": "unmapped",
    "ref-unnamed": "unmapped", "ref-catalog-gone": "unmapped", "ref-missing": "unmapped",
  });
});
it("Avoid mark food_ref_id swap moves the token and excludes the new family", async () => {
  const fake = db({ world: "open" });
  const held = await candidateFoods(fake.client, A);
  expect([held.admittedUniverseIds.includes("chicken-breast-roasted"), held.admittedUniverseIds.includes("white-rice-cooked")])
    .toEqual([true, false]);
  const thigh = { id: "thigh", user_id: A, name: "Chicken, thigh", per_100g: { protein: 25, carbohydrate: 0, fat_total: 8 } };
  fake.tables.user_foods.push(thigh); addRef(fake, "ref-thigh", thigh);
  fake.tables.user_food_prefs.find((row) => row.status === "avoid")!.food_ref_id = "ref-thigh";
  fake.tables.account_rules_clock[0].rules_rev = 6;
  const fresh = await candidateFoods(fake.client, A);
  expect([freshness(held.token, fresh.token), fresh.admittedUniverseIds.includes("chicken-breast-roasted"),
    fresh.admittedUniverseIds.includes("white-rice-cooked")]).toEqual([{ fresh: false, reason: "stale" }, false, true]);
});
it("a ref on the rules' avoid list excludes its family like an Avoid mark; another account's food adds nothing", async () => {
  const fake = db({ world: "open" });
  const rice = { id: "rice", user_id: A, name: "Rice, jasmine", per_100g: null };
  const theirs = { id: "theirs", user_id: "someone-else", name: "Salmon, cooked", per_100g: null };
  fake.tables.user_foods.push(rice, theirs);
  addRef(fake, "ref-rice", rice); addRef(fake, "ref-theirs", theirs); addRef(fake, "ref-usda", null, 77);
  fake.tables.catalog_food_revisions.push({ id: 7, catalog_food_id: 77, description: "Chicken breast, roasted", is_active: true,
    catalog_food_nutrients: [] });
  fake.tables.user_food_prefs = fake.tables.user_food_prefs.filter((row) => row.status !== "avoid");
  fake.tables.food_membership_revisions = [];
  const probe = ["white-rice-cooked", "chicken-breast-roasted", "salmon-wild-sockeye-cooked"];
  const admitted = async (refs: string[]) => {
    fake.tables.constraint_profiles[0].avoid_food_ref_ids = refs;
    const ids = (await candidateFoods(fake.client, A)).admittedUniverseIds;
    return probe.filter((id) => ids.includes(id));
  };
  expect(await admitted([])).toEqual(probe);
  expect(await admitted(["ref-rice"])).toEqual(["chicken-breast-roasted", "salmon-wild-sockeye-cooked"]);
  expect(await admitted(["ref-usda"])).toEqual(["white-rice-cooked", "salmon-wild-sockeye-cooked"]);
  expect(await admitted(["ref-theirs"])).toEqual(probe);
});
it("a failed read of an avoided ref's name admits nothing", async () => {
  const fake = db({ world: "open" }, ["user_foods"]);
  fake.tables.user_food_prefs = fake.tables.user_food_prefs.filter((row) => row.status !== "avoid");
  addRef(fake, "ref-rice", { id: "rice", user_id: A, name: "Rice, jasmine", per_100g: null });
  const run = (refs: string[]) => { fake.tables.constraint_profiles[0].avoid_food_ref_ids = refs; return code(candidateFoods(fake.client, A)); };
  expect([await run([]), await run(["ref-rice"])]).toEqual(["admitted", "503 admission_unavailable"]);
});
it("catalog description or nutrient change is followed by fresh admission", async () => {
  const fake = db();
  addRef(fake, "ref-cat", null, 77);
  const rev = { id: 7, catalog_food_id: 77, description: "Lentils, cooked", is_active: true,
    catalog_food_nutrients: [["protein", 9], ["carbohydrate", 20], ["fat_total", 0.4]]
      .map(([nutrient_code, amount_per_100g]) => ({ nutrient_code, amount_per_100g })) };
  fake.tables.catalog_food_revisions.push(rev);
  const eligible = eligibleOnly(["ref-cat"], [77]);
  expect((await candidateFoods(fake.client, A, { eligible })).admittedRefIds).toEqual(["ref-cat"]);
  rev.description = "Salmon, cooked";
  expect((await candidateFoods(fake.client, A, { eligible })).excluded)
    .toContainEqual({ id: "ref-cat", verdict: "blocked", reason: "avoid_family" });
  rev.description = "Lentils, cooked";
  rev.catalog_food_nutrients[0].amount_per_100g = null as unknown as number;
  expect((await candidateFoods(fake.client, A, { eligible })).excluded)
    .toContainEqual({ id: "ref-cat", verdict: "unverified", reason: "nutrition_unknown" });
});
it.each(["constraint_profiles", "user_food_prefs", "food_membership_revisions", "user_settings",
  "user_dietary_profiles", "account_rules_clock", "evidence_clock"])("failed read of %s admits nothing", async (table) => {
  expect(await code(candidateFoods(db({ world: "open" }, [table]).client, A)))
    .toMatch(/^(503 admission_unavailable|503 rules_version_unavailable)$/);
});
it("failed Eats evidence admits nothing, including with nothing Favored", async () => {
  const unavail = { status: "unavailable", preferenceFlags: [], byIdentity: {} };
  evidence.answer = unavail; expect(await code(candidateFoods(db({ world: "open" }).client, A))).toBe("503 admission_unavailable");
  const fake = db({ world: "open" });
  fake.tables.user_food_prefs = fake.tables.user_food_prefs.filter((row) => row.status !== "eats");
  evidence.answer = { status: "ready", preferenceFlags: [], byIdentity: {} };
  expect((await candidateFoods(fake.client, A)).admittedUniverseIds).toContain("chicken-breast-roasted");
  evidence.answer = unavail; expect(await code(candidateFoods(fake.client, A))).toBe("503 admission_unavailable");
});
it.each(["account_rules_clock", "evidence_clock"].map((t) =>
  t === "account_rules_clock" ? [t, "rules_rev", 6, { rulesVersion: 6, evidenceVersion: 2 }] : [t, "evidence_rev", 3, null]
) as [string, string, number, object | null][])("admits nothing when %s.%s advances mid-read", async (table, col, next, tok) => {
  const fake = db({ world: "open" });
  const clock = (fake.tables[table] as Row[])[0];
  const eligible = async (...args: Parameters<typeof eligibleFoods>) => {
    const a = await eligibleFoods(...args); clock[col] = next; return a;
  };
  expect(await code(candidateFoods(fake.client, A, { eligible }))).toBe("409 rules_changed");
  if (tok) expect((await candidateFoods(fake.client, A)).token).toEqual(tok);
});
