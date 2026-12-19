import { beforeEach, describe, expect, it } from "vitest";
import { accountTaste } from "@/lib/server/taste-admission";
import { favorableResolver, favorTasteKey, parseTasteKey, type FavorPorts } from "@/lib/server/taste-favor";
import { bumpClock, clockOf, favorPorts, sessionClient, type FavorCall } from "@/tests/helpers/favor-fakes";
import type { Row } from "@/tests/helpers/occasion-fake-db";
import { A, B, NOW, REF, TODAY, catRef, tastePorts, tasteTables, type FixturePorts } from "@/tests/helpers/taste-fixture";
let tables: Record<string, Row[]>, ports: FixturePorts, favor: FavorPorts & { calls: FavorCall[] };
const OK = { favored: true, refs: 1, skippedAvoid: 0, rulesRevision: 7 };
const client = () => sessionClient(tables), snap = () => JSON.stringify(tables);
const post = (key: unknown, u = A) => favorTasteKey(client(), u, key, TODAY, favor, NOW);
const rej = (key: unknown, u = A) => post(key, u).then(() => null,
  (e: { status: number; code: string }) => ({ status: e.status, code: e.code }));
const expectRej = async (k: unknown, status: number, code: string, u = A) =>
  expect(await rej(k, u), String(k)).toEqual({ status, code });
const fav = async (k: string) => (await accountTaste(client(), A, TODAY, ports, NOW,
  favorableResolver(client(), A, favor, NOW))).items.find((i) => i.key === k)?.favorable;
const owned = (u: string) => JSON.stringify(Object.fromEntries(
  Object.entries(tables).map(([t, rs]) => [t, rs.filter((r) => r.user_id === u)])));
const marks = () => tables.food_membership_revisions.filter((r) => r.user_id === A);
const addMark = (name_norm: string, status: string, rev: number, extra: Row = {}, user_id = A) =>
  tables.food_membership_revisions.push({ user_id, name_norm, status, rev, ...extra });
const addPref = (food_ref_id: string, status = "eats", user_id = A) => tables.user_food_prefs.push({ user_id, food_ref_id, status });
const setMilk = () => { ports.profile = { ...ports.profile, avoid_allergens: ["milk"] }; };
const expectBlocked = async (k: string) => {
  expect(await fav(k)).toBe(false); await expectRej(k, 422, "nothing_to_favor"); expect(favor.calls).toEqual([]); };
const addCreamy = () => { tables.catalog_foods.push({ id: 907, source: "fdc_branded", source_id: "0907" });
  tables.catalog_food_revisions.push({ id: 9070, catalog_food_id: 907, description: "Bananas, creamy", is_active: true });
  tables.food_refs.push({ id: catRef(907), kind: "catalog", catalog_food_id: 907, user_food_id: null }); };
const addOwnChicken = (name: string) => {
  const food = "00000000-0000-4000-8000-000000003001", ref = "00000000-0000-4000-8000-000000003002";
  tables.user_foods.push({ id: food, user_id: A, name, catalog_food_id: 901 });
  tables.food_refs.push({ id: ref, kind: "user", catalog_food_id: null, user_food_id: food });
  tables.log_entries.push({ id: "entry-mine", user_id: A, local_date: TODAY, slot: "meal-2", deleted_at: null });
  tables.log_items.push({ entry_id: "entry-mine", food_ref_id: ref, grams: 150 }); return ref; };
beforeEach(() => { tables = tasteTables(); ports = tastePorts(tables); favor = favorPorts(tables, ports);
  tables.account_rules_clock = [{ user_id: A, rules_rev: 40 }, { user_id: B, rules_rev: 90 }]; });
describe("favorable and POST agree", () => {
  it("favorable on every item is exactly 'POST answers 200'", async () => {
    const items = (await accountTaste(client(), A, TODAY, ports, NOW, favorableResolver(client(), A, favor, NOW))).items;
    expect(items.map((i) => [i.key, i.favorable])).toEqual([["u:banana", true], ["u:chicken-breast-roasted", true],
      ["f:mom's dal", true], ["f:greek yogurt", true], ["u:broccoli-cooked", false], ["u:egg-noodles-cooked", false],
      ["u:spinach-raw", false], ["u:spinach-cooked", false]]);
    for (const i of items) expect((await rej(i.key)) === null, i.key).toBe(i.favorable); });
  it("parses only the two identity shapes, normalized", () => {
    expect(parseTasteKey("u:banana")).toEqual({ kind: "u", id: "banana" });
    expect(parseTasteKey("f:mom's dal")).toEqual({ kind: "f", family: "mom's dal" });
    for (const bad of ["banana", "u:", "u:not-a-food", "f:", "f:Greek Yogurt", "f:greek yogurt, plain", "food:banana",
      "catalog:901", `f:${"a".repeat(200)}`, 7, null, {}]) expect(parseTasteKey(bad), String(bad)).toBeNull(); }); });
describe("the family write set", () => {
  it("allowed Bananas ref beside milk-blocked 'Bananas, creamy': not favorable, 422, nothing written", async () => {
    addCreamy(); setMilk(); const before = snap(); await expectBlocked("u:banana"); expect(snap()).toBe(before); });
  it("writes the allowed family's full set when the item's other family is blocked", async () => {
    const mine = addOwnChicken("Creamy roast chicken (mine)"); setMilk();
    expect(await post("u:chicken-breast-roasted")).toEqual(OK);
    expect(favor.calls.map((c) => c.write.families)).toEqual([[{ name_norm: "chicken", ref_ids: [REF.c901] }]]);
    expect(marks().map((r) => r.name_norm)).toEqual(["chicken"]);
    expect(tables.user_food_prefs.some((p) => p.food_ref_id === mine && p.user_id === A)).toBe(false); });
  it("writes the whole family set with the item's ref, and only after every check", async () => {
    addCreamy(); expect(await post("u:banana")).toMatchObject({ favored: true, refs: 1 });
    const sorted = [REF.c902, REF.c906, catRef(907)].sort();
    expect(favor.calls[0].write).toEqual({ keyFamily: "banana", families: [{ name_norm: "bananas", ref_ids: sorted }],
      allowed: sorted, rulesVersion: 40, evidenceVersion: 500 });
    expect(marks()).toEqual([{ user_id: A, name_norm: "bananas", rev: 1, status: "eats", favor_rev: 1 }]); }); });
describe("marks the session client cannot see", () => {
  it("existing eats mark at rev 100 that every ref carries: 200, no write, idempotent", async () => {
    addMark("bananas", "eats", 100); addPref(REF.c902); addPref(REF.c906); const before = snap();
    for (let i = 0; i < 2; i += 1) expect(await post("u:banana")).toEqual(OK);
    expect(snap()).toBe(before); });
  it("eats mark a later-minted ref lacks: favorable, fills the ref keeping the mark, then nothing", async () => {
    addMark("bananas", "eats", 100, { favor_rev: 100 }); addPref(REF.c902);
    expect(await fav("u:banana")).toBe(true); expect(await post("u:banana")).toEqual(OK);
    expect(favor.calls.map((c) => c.write.families)).toEqual([[{ name_norm: "bananas", ref_ids: [REF.c902, REF.c906].sort() }]]);
    expect(tables.user_food_prefs.filter((p) => p.user_id === A && p.status === "eats"
      && (p.food_ref_id === REF.c902 || p.food_ref_id === REF.c906))).toHaveLength(2);
    expect(marks()).toEqual([{ user_id: A, name_norm: "bananas", status: "eats", rev: 100, favor_rev: 100 }]);
    const after = snap(); await post("u:banana"); expect(snap()).toBe(after); });
  it("a second favor writes nothing", async () => {
    await post("u:chicken-breast-roasted"); const after = snap();
    await post("u:chicken-breast-roasted"); expect(snap()).toBe(after); });
  it.each([["bananas", 3, "u:banana"], ["chicken breast", 2, "u:chicken-breast-roasted"]])(
    "hidden Avoid mark on %s blocks %s: favorable false, 422, no write", async (family, rev, key) => {
      addMark(family, "avoid", rev); await expectBlocked(key); });
  it("another account's Avoid of the same family is not this account's", async () => {
    addMark("bananas", "avoid", 9, {}, B); const before = owned(B);
    expect(await post("u:banana")).toMatchObject({ favored: true }); expect(owned(B)).toBe(before); }); });
describe("drift between the plan and the write", () => {
  it("rule added after judgement, before write: 409 rules_changed, no eats write", async () => {
    const plan = favor.memberships;
    favor.memberships = async (u, fams) => { setMilk(); bumpClock(tables, A); return plan(u, fams); };
    const err = await post("f:greek yogurt").catch((e: { status: number; code: string; rulesVersion: number }) => e);
    expect(err).toMatchObject({ status: 409, code: "rules_changed", rulesVersion: 41 });
    expect(tables.user_food_prefs.some((r) => r.user_id === A && r.food_ref_id === REF.c903)).toBe(false);
    expect(marks()).toEqual([]); });
  it("family write set changed after the plan: 409 rules_changed, nothing written", async () => {
    const write = favor.write; favor.write = async (u, req) => { addCreamy(); return write(u, req); };
    await expectRej("u:banana", 409, "rules_changed"); expect(marks()).toEqual([]); expect(clockOf(tables, A)).toBe(40); });
  it("waits for a pending rule review: 409, nothing written", async () => {
    ports.reviewRequired = async () => true;
    await expectRej("u:banana", 409, "rule_review_required"); expect(favor.calls).toEqual([]); }); });
describe("unknown keys and other accounts", () => {
  it("answers 404 for malformed, out-of-answer, or ref-less keys", async () => {
    for (const k of ["banana", "u:not-a-food", "f:Greek Yogurt", "f:never eaten", "u:turkey-breast-roasted",
      "u:broccoli-cooked", 42]) await expectRej(k, 404, "unknown_key");
    expect(favor.calls).toEqual([]); });
  it("a rule-blocked food is not in the taste answer: 404", async () => {
    setMilk(); await expectRej("f:greek yogurt", 404, "unknown_key"); });
  it("A cannot favor B's food, and B cannot favor A's, by a crafted key", async () => {
    const before = { a: owned(A), b: owned(B) };
    await expectRej("f:b secret stew", 404, "unknown_key", A); await expectRej("f:mom's dal", 404, "unknown_key", B);
    expect(owned(A)).toBe(before.a); expect(owned(B)).toBe(before.b);
    await post("u:chicken-breast-roasted", B);
    expect(favor.calls.every((c) => c.userId === B)).toBe(true); expect(owned(A)).toBe(before.a); }); });
