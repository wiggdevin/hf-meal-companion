import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EligibleFoods } from "@/lib/server/eligible-foods";
import { BREAKFAST, eats, F, MAIN } from "@/tests/helpers/meal-foods";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { repeatUuid } from "./_helpers";
import { rt } from "./_taste_helpers";
const A = repeatUuid("a"), B = repeatUuid("b");
let eligible: EligibleFoods;
vi.mock("@/lib/server/eligible-foods", () => ({ eligibleFoods: vi.fn(async () => eligible) }));
const { mealSnapshot } = await import("@/lib/server/meal-snapshot");
const { mealEvidence, parseMealSnapshot, SNAPSHOT_SCHEMA_VERSION } = await import("@/lib/meals/snapshot");
const { planDay } = await import("@/lib/meals/day");
const NOW = new Date("2026-10-04T15:00:00Z");
const day = (n: number) => new Date(Date.parse("2026-10-04T00:00:00Z") - n * 86_400_000).toISOString().slice(0, 10);
const own = (id: string, name: string, [protein, carbohydrate, fat_total]: [number, number, number], catalog: number | null = null) =>
  ({ id, user_id: A, name, catalog_food_id: catalog, per_100g: { protein, carbohydrate, fat_total } });
const FOODS = [own("tuna", "Tuna, canned in water", [25, 0, 1], 501), own("eggs", "Eggs, whole, cooked", [12.6, 0.7, 9.5]),
  own("toast", "Toast, whole wheat", [13, 43, 4.5]), own("banana", "Banana", [1.1, 23, 0.3])];
let seq = 0;
const log = (userId: string, ref: string, occasion: string | null, age: number, extra: Row = {}): Row[] => {
  const id = `entry-${seq += 1}`;
  return [{ id, user_id: userId, local_date: day(age), occasion, rev: 1, deleted_at: null, note: "secret note",
    eaten_at: `${day(age)}T07:30:00Z`, ...extra }, { entry_id: id, food_ref_id: ref }]; };
const account = (logs: Row[][]) => fakeDb({
  food_refs: [...FOODS.map((f) => ({ id: `ref-${f.id}`, kind: "user", catalog_food_id: null, user_food_id: f.id, user_foods: f })),
    { id: "cat-501", kind: "catalog", catalog_food_id: 501, user_food_id: null, user_foods: null },
    { id: "ref-b-tuna", kind: "user", catalog_food_id: null, user_food_id: "b-tuna", user_foods: null }],
  user_food_prefs: FOODS.map((f) => ({ user_id: A, food_ref_id: `ref-${f.id}`, role: null })),
  user_settings: [{ user_id: A, slot_times: {}, shift_minutes: 0, meals_per_day: 3, time_zone: "UTC" }],
  target_profiles: [], catalog_food_revisions: [], log_entries: logs.map((p) => p[0]), log_items: logs.map((p) => p[1]) });
const tuna = () => [log(A, "ref-tuna", "breakfast", 1), log(A, "ref-tuna", "breakfast", 3), log(A, "cat-501", "breakfast", 5)];
const snap = (logs: Row[][] = tuna()) => mealSnapshot(account(logs).client, A, NOW);
beforeEach(() => { eligible = { eligibleRefIds: [...FOODS.map((f) => `ref-${f.id}`), "cat-501"],
  eligibleFoodIds: FOODS.map((f) => f.id), eligibleCatalogFoodIds: [501], excluded: [], rulesRevision: 3, preferenceFlags: [] }; });
describe("snapshot v2 (D2)", () => {
  it("returns the contract: versions, account, hash, parts, family and occasion evidence", async () => {
    const body = await snap();
    expect(body).toMatchObject({ schemaVersion: SNAPSHOT_SCHEMA_VERSION, rankingVersion: "o2.1", accountId: A,
      computedAt: NOW.toISOString(), inputsHash: expect.stringMatching(/^[0-9a-f]{32}$/), eligible });
    expect(Object.keys(body.foods).sort()).toEqual(["banana", "eggs", "toast", "tuna"]);
    expect(body.foods.tuna).toMatchObject({ userRefId: "ref-tuna", catalogRefId: "cat-501", family: "tuna", parts: ["anchor"] });
    expect([body.foods.tuna.occasion.breakfast.source, body.foods.tuna.occasion.dinner.source]).toEqual(["history", "curated"]);
    expect(body.foods.eggs.occasion.breakfast).toEqual({ score: 1, source: "curated" });
    expect(parseMealSnapshot(rt(body))).not.toBeNull(); });
  it("returns scores and provenance only: no notes, times, items or log ids", async () => {
    const text = JSON.stringify(await snap());
    for (const w of ["secret note", "07:30", "entry-", "food_ref_id", "eaten_at"]) expect(text).not.toContain(w); });
  it("reads history with explicit account filter, live stamped rows only, bounded window", async () => {
    const fake = account(tuna()); await mealSnapshot(fake.client, A, NOW);
    const reads = fake.queries.filter((q) => q.table === "log_entries"); expect(reads.length).toBeGreaterThan(0);
    const req = ["eq:user_id", "is:deleted_at", "not:occasion", "gte:local_date", "lte:local_date"];
    for (const r of reads) expect(r.filters).toEqual(expect.arrayContaining(req)); }); });
describe("snapshot v2 resilience, catalog foods and inputsHash", () => {
  it("stores raw history score without curated prior baked in (WARN 5)", async () => {
    const raw = (await snap()).foods.tuna.occasion.breakfast.score;
    expect(raw).toBeGreaterThanOrEqual(0.75); expect(raw).toBeLessThan(1); });
  it("a failing history read leaves a curated snapshot, not a failed rules read (WARN 9)", async () => {
    const fake = account(tuna()), from = fake.client.from.bind(fake.client);
    (fake.client as unknown as { from: unknown }).from = (t: string) =>
      t === "log_entries" ? (() => { throw new Error("column log_entries.occasion does not exist"); })() : from(t);
    const body = await mealSnapshot(fake.client, A, NOW);
    expect(body.eligible).toEqual(eligible); expect(body.foods.tuna.occasion.breakfast.source).toBe("curated"); });
  it("an item swap moves inputsHash even when entry rev did not (WARN 7)", async () => {
    const before = await snap(), logs = tuna(); logs[0][1].food_ref_id = "ref-eggs";
    expect((await snap(logs)).inputsHash).not.toBe(before.inputsHash); });
  it("catalog-only Eats foods take parts from active revision nutrition", async () => {
    eligible = { ...eligible, eligibleRefIds: [...eligible.eligibleRefIds, "cat-77"], eligibleCatalogFoodIds: [501, 77] };
    const fake = account([]);
    fake.tables.food_refs.push({ id: "cat-77", kind: "catalog", catalog_food_id: 77, user_food_id: null, user_foods: null });
    fake.tables.catalog_food_revisions.push({ catalog_food_id: 77, is_active: true, description: "Black beans, cooked",
      catalog_food_nutrients: [{ nutrient_code: "protein", amount_per_100g: 8.9 },
        { nutrient_code: "carbohydrate", amount_per_100g: 23.7 }, { nutrient_code: "fat_total", amount_per_100g: 0.5 }] });
    expect((await mealSnapshot(fake.client, A, NOW)).foods["catalog:77"])
      .toMatchObject({ userRefId: null, catalogRefId: "cat-77", parts: ["anchor", "starch"] }); });
  it("a role change on an eligible food moves parts and inputsHash", async () => {
    const before = await snap([]), fake = account([]);
    fake.tables.user_food_prefs.find((r) => r.food_ref_id === "ref-toast")!.role = "protein";
    const after = await mealSnapshot(fake.client, A, NOW);
    expect(after.foods.toast.parts).not.toEqual(before.foods.toast.parts);
    expect(after.inputsHash).not.toBe(before.inputsHash); }); });
describe("acceptance 7: history follows the account's own live log", () => {
  it.each([
    ["deleted entry drops below 3-day bar", () => { const l = tuna(); l[2][0].deleted_at = "2026-10-04T09:00:00Z"; return l; }, 0],
    ["edited entry moved to lunch changes signal and hash",
      () => { const l = tuna(); Object.assign(l[0][0], { occasion: "lunch", rev: 2 }); return l; }, 1],
    ["old row with no stamped occasion is never counted", () => { const l = tuna(); l[1][0].occasion = null; return l; }, 0],
    ["another account's history never appears", () => [log(B, "ref-tuna", "breakfast", 1), log(B, "ref-tuna", "breakfast", 2),
      log(B, "cat-501", "breakfast", 3), log(A, "ref-tuna", "breakfast", 4)], 0],
  ])("%s", async (_l, makeLogs, checkHash) => {
    const before = checkHash ? await snap() : null, body = await snap(makeLogs());
    expect(body.accountId).toBe(A); expect(body.foods.tuna.occasion.breakfast.source).toBe("curated");
    if (before) expect(body.inputsHash).not.toBe(before.inputsHash); }); });
describe("phone/server parity (acceptance 4 for O2)", () => {
  it("identical foods, targets, schedule, date and snapshot give the identical day", async () => {
    const snapshot = await snap(), foods = eats(F.eggs, F.toast, F.tuna, F.banana, F.oliveOil);
    const slots = [{ id: "meal-1" as const, target: BREAKFAST, clock: "07:30" },
      { id: "meal-2" as const, target: MAIN, clock: "12:30" }, { id: "meal-3" as const, target: MAIN, clock: "18:30" }];
    const server = planDay("2026-10-04", slots, foods, undefined, mealEvidence(snapshot, foods));
    const wire = parseMealSnapshot(rt(snapshot))!, phoneFoods = Object.fromEntries(Object.entries(foods).reverse());
    const refs = { tuna: { userRefId: "ref-tuna", catalogRefId: "cat-501" } };
    expect(JSON.stringify(planDay("2026-10-04", slots, phoneFoods, undefined, mealEvidence(wire, phoneFoods, refs))))
      .toBe(JSON.stringify(server));
    expect(mealEvidence(wire, phoneFoods, refs).history)
      .toEqual({ "tuna, canned in water": { breakfast: expect.any(Number) } }); }); });
