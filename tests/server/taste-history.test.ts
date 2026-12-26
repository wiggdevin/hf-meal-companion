import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { H_HALF_LIFE_DAYS, M_HALF_LIFE_DAYS } from "@/lib/meals/taste";
import { accountTaste, type TasteResponse } from "@/lib/server/taste-admission";
import { favorableResolver } from "@/lib/server/taste-favor";
import { favorPorts } from "@/tests/helpers/favor-fakes";
import { ID_BATCH } from "@/lib/server/date-chunks";
import { A, B, LIST_A, NOW, REF, TODAY, day, tasteDb, tastePorts, tasteTables, type FixturePorts }
  from "@/tests/helpers/taste-fixture";
import type { Row } from "@/tests/helpers/occasion-fake-db";
import { r4 } from "./_taste_helpers";
type Item = TasteResponse["items"][number];
const GOLDEN = JSON.parse(readFileSync(new URL("../meals/__golden__/taste-w3.golden.json", import.meta.url),
  "utf8")) as TasteResponse;
let tables: Record<string, Row[]>, ports: FixturePorts;
beforeEach(() => { tables = tasteTables(); ports = tastePorts(tables); });
const read = (u = A) => { const { client } = tasteDb(tables);
  return accountTaste(client, u, TODAY, ports, NOW, favorableResolver(client, u, favorPorts(tables, ports), NOW)); };
const item = (b: TasteResponse, k: string) => b.items.find((r) => r.key === k);
const itemOf = async (k: string) => item(await read(), k)!;
const d4 = (ages: number[], half: number, w = 1) => r4(ages.reduce((s, a) => s + w * 0.5 ** (a / half), 0));
const avoid = (food_ref_id: string) => tables.user_food_prefs.push({ user_id: A, food_ref_id, status: "avoid" });
const setMilk = (on: boolean) => { ports.profile = { ...ports.profile, avoid_allergens: on ? ["milk"] : [] }; };
describe("W3 acceptance 1: fixed history gives exact deduplicated H, Q and M (golden file)", () => {
  it("matches the golden file exactly", async () => { expect(await read()).toEqual(GOLDEN); });
  it("counts each recipe meal once (consumed recipe + duplicate logs = 1 episode)", async () => {
    const c = await itemOf("u:chicken-breast-roasted");
    expect(c.days180).toBe(8); expect(c.provenance.sources).toEqual({ log: 5, recipe: 1, tick: 5, mixed_dish: 0 });
    expect(c.provenance.collapsed).toBe(2); expect(c.favored).toBe(true);
    expect(c.h).toBe(d4([0, 1, 2, 3, 4, 5, 8, 15], H_HALF_LIFE_DAYS)); });
  it("weighs name family at half and mixed dish estimated input at half again", async () => {
    const b = await read();
    expect(item(b, "f:greek yogurt")).toMatchObject({ name: "Greek yogurt, plain", days180: 5, q: 0.5,
      h: d4([5, 6, 7, 8, 9], H_HALF_LIFE_DAYS, 0.5) });
    expect(item(b, "u:broccoli-cooked")).toMatchObject({ days180: 2,
      h: r4(0.5 ** (15 / H_HALF_LIFE_DAYS) + 0.5 * 0.5 ** (12 / H_HALF_LIFE_DAYS)),
      provenance: expect.objectContaining({ estimated: true, sources: { log: 0, recipe: 1, tick: 0, mixed_dish: 1 } }) });
    expect(item(b, "u:egg-noodles-cooked")).toBeDefined(); expect(b.items.some((r) => r.key.includes("lasagna"))).toBe(false); });
  it("drops items under 10 g, gramless recipe lines and non-countable foods", async () => {
    const keys = (await read()).items.map((r) => r.key);
    expect(keys).not.toContain("u:olive-oil"); expect(keys).not.toContain("u:lemon");
    expect(keys.some((k) => k.includes("salt"))).toBe(false); });
  it("M counts 31 independent episodes over 26 days with a 90-day half-life", async () => {
    const b = await read(); expect(b.episodes).toBe(31); expect(b.m).toBeCloseTo(GOLDEN.m, 4);
    expect(b.m).toBeLessThan(31); expect(M_HALF_LIFE_DAYS).toBe(90); });
  it("Q dates by creation, counts live manual lines only, drops lines on deleted lists", async () => {
    const b = await itemOf("u:banana"); expect(b.q).toBe(1); expect(b.provenance.choices.shopping_manual).toBe(1);
    tables.shopping_lines.push({ user_id: A, period_id: LIST_A, origin: "manual", name: "Bananas",
      identity: { foodRefId: REF.c902 }, deleted_at: null, rev: 2, updated_at: `${TODAY}T09:00:00.000Z` });
    expect((await itemOf("u:banana")).q).toBe(1);
    for (const l of tables.shopping_periods) if (l.id === LIST_A) l.deleted_at = "2026-10-01T00:00:00Z";
    expect(item(await read(), "u:banana")?.provenance.choices.shopping_manual ?? 0).toBe(0); }); });
describe("a food the app put on the list is not a choice", () => {
  const add = (name: string, status: string, ref: string | null = null) => tables.shopping_lines.push({ user_id: A, period_id: LIST_A,
    origin: "manual", name, identity: ref ? { foodRefId: ref } : null, deleted_at: null, rev: 1, updated_at: `${day(1)}T10:00:00.000Z`,
    purchase_conversion_status: status });
  it("leaves the taste as it was after a suggested line, and counts one the person typed", async () => {
    add("Bananas", "estimated", REF.c902); add("Kefir", "estimated"); expect(await read()).toEqual(GOLDEN);
    add("Bananas", "unknown", REF.c902);
    expect((await itemOf("u:banana")).provenance.choices.shopping_manual).toBe(2); }); });
describe("W3 acceptance 2: deleting or moving an entry changes the next read", () => {
  it.each([
    ["deleted log stops counting", "f:mom's dal", () => {
      const id = tables.log_items.find((r) => r.food_ref_id === REF.dal)!.entry_id;
      tables.log_entries.find((r) => r.id === id)!.deleted_at = "2026-10-06T10:00:00Z";
    }, (b: Item, a: Item) => { expect(a.days180).toBe(b.days180 - 1); expect(a.h).toBeLessThan(b.h); }],
    ["moved log counts on new date", "u:chicken-breast-roasted", () => {
      const id = tables.log_items.find((r) => r.food_ref_id === REF.c901 && r.grams === 150)!.entry_id;
      tables.log_entries.find((r) => r.id === id)!.local_date = day(40);
    }, (_b: Item, a: Item) => { expect(a.days180).toBe(9); expect(a.h).not.toBe(item(GOLDEN, "u:chicken-breast-roasted")!.h); }],
    ["unticked slot stops counting", "f:greek yogurt", () => {
      const row = tables.plan_days.find((r) => r.user_id === A && r.local_date === day(9))!;
      (row.eaten_slots as Row)["meal-5"] = { eaten_at: null, changed_at: "2026-10-06T10:00:00Z" };
    }, (_b: Item, a: Item) => expect(a.days180).toBe(4)],
  ])("%s", async (_l, k, mutate, check) => { const b = await itemOf(k); mutate(); check(b, await itemOf(k)); }); });
describe("W3 acceptance 3: another account's rows never appear", () => {
  it("B's rows are absent and change nothing for A", async () => {
    const withB = await read(); expect(JSON.stringify(withB)).not.toMatch(/secret|b-secret/i);
    for (const t of Object.keys(tables)) tables[t] = tables[t].filter((r) => r.user_id !== B);
    expect(await read()).toEqual(withB); });
  it("every read of an account-owned table carries eq:user_id", async () => {
    const db = tasteDb(tables); await accountTaste(db.client, A, TODAY, ports, NOW);
    const owned = ["log_entries", "plan_days", "recipe_plan_selections", "shopping_lines", "shopping_periods",
      "user_food_prefs", "user_foods"];
    const reads = db.queries.filter((q) => owned.includes(q.table));
    expect(new Set(reads.map((q) => q.table))).toEqual(new Set(owned));
    for (const q of reads) expect(q.filters).toContain("eq:user_id"); });
  it("B sees only its own rows under its own Avoid list", async () => {
    const b = await read(B);
    expect(b.items.map((r) => r.key).sort()).toEqual(["f:b secret stew", "u:chicken-breast-roasted"]);
    expect(b.items.find((r) => r.key === "u:chicken-breast-roasted")?.days180).toBe(1);
    expect(JSON.stringify(b)).not.toMatch(/dal|yogurt|noodles/i); }); });
describe("W3 acceptance 4: Avoid and blocking rules hold evidence out; removing restores it", () => {
  it.each([
    ["Avoid mark on family member", () => avoid(REF.c906), () => tables.user_food_prefs.pop(), (b: TasteResponse) => {
      expect(item(b, "u:banana")).toBeUndefined(); expect(b.episodes).toBeLessThan(GOLDEN.episodes); }],
    ["allergen rule", () => setMilk(true), () => setMilk(false), (b: TasteResponse) => {
      expect(item(b, "f:greek yogurt")).toBeUndefined(); expect(b.episodes).toBe(GOLDEN.episodes - 1); }],
    ["Avoid-marked mixed dish", () => avoid(REF.c904), () => tables.user_food_prefs.pop(), (b: TasteResponse) => {
      expect(item(b, "u:spinach-cooked")).toBeUndefined();
      expect(item(b, "u:broccoli-cooked")).toMatchObject({ days180: 1, provenance: expect.objectContaining({
        estimated: false, sources: { log: 0, recipe: 1, tick: 0, mixed_dish: 0 } }) }); }],
  ])("%s removes evidence; removing restores golden", async (_l, apply, undo, check) => {
    apply(); check(await read()); undo(); expect(await read()).toEqual(GOLDEN); });
  it("tick keyed to a catalog food with a blocked account food is judged on that account food too", async () => {
    const OWN = "0b9c2f7e-1a2b-4c3d-8e4f-5a6b7c8d9e0f";
    tables.user_foods.push({ id: OWN, user_id: A, name: "Chicken breast, creamy", catalog_food_id: 901 });
    tables.food_refs.push({ id: REF.creamy, kind: "user", catalog_food_id: null, user_food_id: OWN });
    for (const [age, foodKey] of [[20, "catalog:901"], [25, `food:${OWN}`]] as const) {
      tables.plan_days.push({ user_id: A, local_date: day(age),
        eaten_slots: { "meal-6": { eaten_at: "2026-10-01T08:00:00Z", changed_at: "2026-10-01T08:00:00Z" } },
        item_overrides: { "meal-6": { baseMealId: "gen", components: [
          { name: "Chicken breast, creamy", qty: 150, unit: "g", role: "protein", macros: {}, foodKey }] } } }); }
    const open = await itemOf("u:chicken-breast-roasted"); expect(open.days180).toBe(10);
    setMilk(true); const ruled = await itemOf("u:chicken-breast-roasted");
    expect(ruled.days180).toBe(5); expect(ruled.provenance.sources.tick).toBe(0);
    setMilk(false); expect(await itemOf("u:chicken-breast-roasted")).toEqual(open); });
  it("unreadable rule check fails closed", async () => {
    ports.evidence = async () => ({ status: "unavailable", preferenceFlags: [], byIdentity: {} });
    const b = await read(); expect(b.items).toEqual([]); expect(b.m).toBe(0); });
  it("pending rule review answers 409", async () => {
    ports.reviewRequired = async () => true;
    await expect(read()).rejects.toMatchObject({ status: 409, code: "rule_review_required" }); }); });
describe("W3 acceptance 5: reads are bounded by date chunks and id batches", () => {
  it("date-keyed reads carry closed windows inside 180 days; id reads stay within ID_BATCH", async () => {
    for (let i = 0; i < 260; i += 1) {
      tables.log_entries.push({ id: `bulk-${i}`, user_id: A, local_date: day(i % 30), slot: "meal-6", deleted_at: null });
      tables.log_items.push({ entry_id: `bulk-${i}`, food_ref_id: REF.c902, grams: 100 }); }
    const db = tasteDb(tables); await accountTaste(db.client, A, TODAY, ports, NOW);
    for (const q of db.queries.filter((x) => ["log_entries", "plan_days", "recipe_plan_selections"].includes(x.table)))
      expect(q.filters).toEqual(expect.arrayContaining(["eq:user_id", "gte:local_date", "lte:local_date"]));
    for (const q of db.queries.filter((x) => x.table === "shopping_lines"))
      expect(q.filters).toEqual(expect.arrayContaining(["eq:user_id", "gte:updated_at", "lte:updated_at"]));
    expect(db.inSizes.length).toBeGreaterThan(0);
    for (const { size } of db.inSizes) expect(size).toBeLessThanOrEqual(ID_BATCH);
    expect(db.inSizes.filter((x) => x.table === "log_items").length).toBeGreaterThanOrEqual(3);
    for (const batch of ports.evidenceCalls) expect(batch.length).toBeLessThanOrEqual(ID_BATCH); });
  it("rows older than the window never count", async () => {
    tables.log_entries.push({ id: "old", user_id: A, local_date: day(180), slot: "meal-1", deleted_at: null });
    tables.log_items.push({ entry_id: "old", food_ref_id: REF.c904, grams: 300 }); expect(await read()).toEqual(GOLDEN); }); });
