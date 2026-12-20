import { beforeEach, describe, expect, it, vi } from "vitest";
import { UNIVERSE } from "@/lib/foods/universe/manifest";
import type { MealSnapshotV3, SnapshotFoodV3 } from "@/lib/meals/snapshot-v3";
import { HttpError } from "@/lib/server/auth";
import { fakeDb } from "@/tests/helpers/occasion-fake-db";
import { A, eatsEvidence, type WorldOptions } from "@/tests/helpers/world-fixtures";
import { rt, V3_NEUTRAL, V3_NOW, worldTablesV3 } from "./_taste_helpers";
vi.mock("server-only", () => ({}));
const ev = vi.hoisted(() => ({ answer: null as unknown }));
vi.mock("@/lib/coach/suggest-policy", async (o) => ({
  ...(await o<typeof import("@/lib/coach/suggest-policy")>()), loadSuggestionEvidence: async () => ev.answer }));
const { mealSnapshotV3, checkByteBudget, snapshotV3Overages, resetSnapshotV3Overages } =
  await import("@/lib/server/meal-snapshot-v3");
const { parseMealSnapshotV3, SNAPSHOT_V3_MAX_BYTES } = await import("@/lib/meals/snapshot-v3");
const bytesOf = (b: unknown) => Buffer.byteLength(JSON.stringify(b), "utf8");
const v3 = (opts: WorldOptions = {}, deps: Parameters<typeof mealSnapshotV3>[3] = {}) =>
  mealSnapshotV3(fakeDb(worldTablesV3(opts)).client, A, V3_NOW, { prior: V3_NEUTRAL, ...deps });
const sized = (favCount: number, uniCount: number): MealSnapshotV3 => {
  const mk = (n: number, src: "favored" | "universe") => Object.fromEntries(Array.from({ length: n }, (_, i) => {
    const u = `${src}-${i}`, isU = src === "universe";
    return [isU ? `universe:${u}` : u, { userRefId: isU ? null : `ref-${u}`, catalogRefId: null, universeId: isU ? u : null,
      source: src, z: { base: 0.12, occasion: { lunch: 0.2, dinner: -0.1 } }, reasons: ["favored", "eaten", "cuisine"],
      history: { lunch: 0.4 }, facets: { lunch: 0.6 }, plate: { meat: "present", dairy: "absent" } } satisfies SnapshotFoodV3]; }));
  const fav = mk(favCount, "favored"), uni = mk(uniCount, "universe"), refs = Object.values(fav).map((f) => f.userRefId!);
  return { schemaVersion: 3, rankingVersion: "r", universeVersion: "u", universeHash: "h", prefVersion: "p",
    priorVersion: "population", graphVersion: "none", accountId: A, rulesVersion: 1, evidenceVersion: 1,
    computedAt: V3_NOW.toISOString(), inputsHash: "hash", world: "open", focusUntil: null, plateRules: [],
    admittedUniverseIds: Object.values(uni).map((f) => f.universeId!), admittedRefIds: refs, foods: { ...fav, ...uni },
    excluded: [], eligible: { eligibleRefIds: refs, eligibleFoodIds: [], eligibleCatalogFoodIds: [] } };
};
beforeEach(() => { ev.answer = eatsEvidence(); vi.stubEnv("OPEN_WORLD_ENABLED", "1"); vi.stubEnv("OPEN_WORLD_USER_IDS", "*"); });
describe("snapshot v3 for an open account", () => {
  it("parses under the strict contract, stamped with the admission token", async () => {
    const p = parseMealSnapshotV3(rt(await v3({ world: "open" })))!;
    expect(p).toMatchObject({ schemaVersion: 3, world: "open", accountId: A, rulesVersion: 5, evidenceVersion: 2,
      prefVersion: "pref-2", focusUntil: null, plateRules: [], admittedRefIds: ["ref-bread", "ref-chicken"] });
    expect(p.admittedUniverseIds.length).toBeGreaterThan(100);
    expect(p.admittedUniverseIds.some((id) => id.includes("salmon"))).toBe(false);
    expect(Object.keys(p.foods).some((id) => id.includes("salmon"))).toBe(false);
    expect(p.foods.chicken).toMatchObject({ source: "favored", userRefId: "ref-chicken", universeId: null });
    expect(p.foods.chicken.reasons).toContain("favored"); expect(p.foods.chicken.z.base).toBeGreaterThan(0); });
  it("answers the v2 body for a closed account", async () => {
    const b = await v3({ world: "closed" }) as unknown as Record<string, unknown>;
    expect(b.schemaVersion).toBe(2); expect(b.world).toBeUndefined(); });
  it("carries no cohort, sex, age band, country, race or ethnicity field (acceptance 9)", async () => {
    const text = JSON.stringify(await v3({ world: "open", flags: ["kosher"] }, {
      prior: () => ({ prior: { status: "loaded", byCohort: new Map([["national", new Map([["2-milk", 0.2]])],
        ["female_30_39", new Map([["2-milk", 0.3]])]]) }, cohort: "female_30_39" }) })).toLowerCase();
    for (const w of ["cohort", "female", "male", "sex", "birth", "age_band", "30_39", "country", "\"US\"", "race",
      "ethnic", "hispanic", "n_eff"]) expect([w, text.includes(w.toLowerCase())]).toEqual([w, false]); });
  it("bounded universe pool alone stays at most 250 KB (acceptance 5)", async () => {
    const b = await v3({ world: "open", flags: ["kosher"] }, { taste: async () => ({
      profile: { m: 30, identities: UNIVERSE.map((e, i) => ({ key: `u:${e.id}`, name: e.id, h: (i % 7) + 0.5, q: i % 3,
        days180: 3, episodes: 3, lastOn: "2026-10-05", provenance: { match: "universe" as const, estimated: false,
          sources: { log: 1, recipe: 0, tick: 0, mixed_dish: 0 }, collapsed: 0,
          choices: { swap_pick: 0, plan_add: 0, shopping_manual: 0 } } })) }, identities: new Map() }) });
    console.info(`snapshot v3 largest body: ${bytesOf(b)} bytes, ${Object.keys((b as { foods: object }).foods).length} foods`);
    expect(bytesOf(b)).toBeLessThanOrEqual(SNAPSHOT_V3_MAX_BYTES);
    expect(parseMealSnapshotV3(rt(b))?.plateRules).toEqual(["kosher_meat_dairy"]); });
  it("sends over-budget body complete and counts overages without trimming", () => {
    const body = sized(300, 1000); expect(bytesOf(body)).toBeGreaterThan(SNAPSHOT_V3_MAX_BYTES);
    expect(parseMealSnapshotV3(rt(checkByteBudget(body)))).not.toBeNull(); expect(checkByteBudget(body)).toEqual(body);
    resetSnapshotV3Overages(); expect(snapshotV3Overages()).toBe(0);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    checkByteBudget(body); expect(snapshotV3Overages()).toBe(1);
    checkByteBudget(body); expect(snapshotV3Overages()).toBe(2);
    expect(spy).toHaveBeenCalledTimes(2); spy.mockRestore(); });
  it("keeps realistic bodies under 250 KB without bumping the overage counter", () => {
    resetSnapshotV3Overages(); const body = sized(20, UNIVERSE.length);
    expect(bytesOf(body)).toBeLessThanOrEqual(SNAPSHOT_V3_MAX_BYTES);
    expect(checkByteBudget(body)).toEqual(body); expect(snapshotV3Overages()).toBe(0); });
  it("answers 409 rules_changed when a rule write commits mid-build", async () => {
    const t = worldTablesV3({ world: "open" });
    const run = mealSnapshotV3(fakeDb(t).client, A, V3_NOW, { prior: V3_NEUTRAL, taste: async () => {
      t.account_rules_clock[0].rules_rev = 6; return { profile: { m: 0, identities: [] }, identities: new Map() }; } });
    await expect(run).rejects.toMatchObject({ status: 409, code: "rules_changed" }); expect(HttpError).toBeDefined(); });
  it("failed taste read drops personal evidence only; admitted sets unchanged", async () => {
    const ok = await v3({ world: "open" }) as { admittedUniverseIds: string[]; admittedRefIds: string[] };
    const fail = await v3({ world: "open" }, { taste: async () => { throw new Error("history down"); } }) as typeof ok;
    expect(fail.admittedUniverseIds).toEqual(ok.admittedUniverseIds); expect(fail.admittedRefIds).toEqual(ok.admittedRefIds); });
  it("real taste read runs on the account's own rows", async () => {
    expect(parseMealSnapshotV3(rt(await v3({ world: "open" }, { taste: undefined })))).not.toBeNull(); }); });
