// Constraint-policy half of applyLogEntry (contracts §9a(d)) using a fake Supabase client.
import { describe, expect, it } from "vitest";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { entryFingerprint } from "@/lib/sync/fingerprint";
import { toBytea } from "@/lib/server/tokens";
import { LABEL_FOOD_PLACEHOLDER_REF } from "./log-label-food";
import { DRAFT_ID, ENTRY_ID, fakeClient, ITEM_ID, PER_100G, REF_A, req, type Row } from "@/tests/helpers/log-fake-client";
import { RULES_UNREADABLE_MESSAGE } from "@/lib/coach/log-policy";
import { applyLogEntry } from "./log";

const RULES = { user_id: "u1", custom_rules: [], ...TEST_PROFILE };
const BASE = { id: ITEM_ID, seq: 1, food_ref_id: REF_A, qty: 1, unit: "g", grams: 100 };
const CAT = [{ id: REF_A, kind: "catalog", user_food_id: null, catalog_food_id: 7 }];
const BARE = [{ id: REF_A, kind: "catalog", user_food_id: null }];
const flg = (out: unknown) => (out as { flagged?: unknown }).flagged;
const run = async (tables: Record<string, Row[]>, item: Row = BASE,
  opts?: { body?: Row; labelFood?: Row; rpc?: Record<string, unknown> }) => {
  const db = fakeClient({ tables, rpc: { apply_sync_op: { status: "applied", rev: 1 }, ...opts?.rpc } });
  const out = await applyLogEntry(db.client, "u1", req([item], opts?.body),
    opts?.labelFood ? ({ labelFood: opts.labelFood } as never) : undefined);
  return { db, out };
};
const cat = (id: number, tags: string[], extra: Record<string, Row[]> = {}) => ({
  food_refs: CAT, catalog_food_revisions: [{ id, catalog_food_id: 7, is_active: true }],
  catalog_ingredients: [{ food_revision_id: id, allergen_tags: tags }], ...extra,
});
const labelRun = (profile: Row, name: string, ingredientsText: string, grams: number) => run(
  { food_refs: [{ id: "ref-for-label", kind: "user", user_food_id: "user_foods-new" }], constraint_profiles: [profile] },
  { id: ITEM_ID, seq: 0, food_ref_id: LABEL_FOOD_PLACEHOLDER_REF, qty: 1, unit: "whole", grams },
  { body: { method: "label", draft_id: DRAFT_ID, save_label_as_food: true },
    labelFood: { name, per100g: PER_100G, ingredientsText, allergenTags: [] }, rpc: { get_or_create_food_ref: "ref-for-label" } },
);
const blk = (r: string) => `blocked:${r}`;
const rev = (id: number) => ({ ...BASE, food_revision_id: id });
describe("applyLogEntry — constraint policy (contracts §9a(d))", () => {
  it.each<[string, Record<string, Row[]>, Row, string]>([
    ["catalog gluten", cat(10, ["gluten"], { constraint_profiles: [RULES] }), rev(10), blk("allergen:gluten")],
    ["catalog dairy", cat(11, ["dairy"], { constraint_profiles: [RULES] }), rev(11), blk("allergen:dairy")],
    ["catalog apple", cat(12, ["apple"], { constraint_profiles: [RULES] }), rev(12), blk("allergen:apple")],
    ["avoid-listed (never refuses)", cat(13, [], { user_food_prefs: [{ food_ref_id: REF_A, status: "avoid" }] }),
      rev(13), blk("avoid_list")],
    ["eats (only unread mark)", cat(14, [], { user_food_prefs: [{ food_ref_id: REF_A, status: "eats" }] }),
      rev(14), RULES_UNREADABLE_MESSAGE],
    ["unpinned catalog active rev", { food_refs: CAT, catalog_food_revisions: [{ id: 70, catalog_food_id: 7, is_active: true },
      { id: 69, catalog_food_id: 7, is_active: false }], catalog_ingredients: [{ food_revision_id: 70, allergen_tags: ["gluten"] }],
    constraint_profiles: [RULES] }, BASE, blk("allergen:gluten")],
    ["user food avoided allergen", { food_refs: [{ id: REF_A, kind: "user", user_food_id: "uf-1" }],
      user_foods: [{ id: "uf-1", allergen_tags: ["dairy"] }], constraint_profiles: [RULES] }, BASE, blk("allergen:dairy")],
  ])("marks %s", async (_l, tables, item, msg) => {
    const { out } = await run(tables, item);
    expect(out).toMatchObject({ status: "ok" });
    expect(flg(out)).toEqual([{ path: "items.0", message: msg }]);
  });
  it("passes no-evidence item through as unverified", async () => {
    expect((await run({ food_refs: BARE })).out).toMatchObject({ status: "ok" });
  });
  it("saves a blocked label food and marks the entry", async () => {
    const { db, out } = await labelRun(RULES, "Wheat crackers", "wheat flour, salt", 90);
    expect(out).toMatchObject({ status: "ok", flagged: [{ path: "items.0", message: blk("allergen:gluten") }] });
    expect(db.inserted.some((i) => i.table === "user_foods")).toBe(true);
  });
  it("marks LABEL ingredients peanut even when client tags omit it", async () => {
    const p = { user_id: "u1", avoid_allergens: ["peanut"], avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] };
    expect((await labelRun(p, "Trail mix", "peanuts, raisins, almonds", 40)).out)
      .toMatchObject({ status: "ok", flagged: [{ path: "items.0", message: blk("allergen:peanut") }] });
  });
  it.each([[0.42, 0.42], [undefined, null]])("passes confidence %s as %s", async (input, exp) => {
    const { db } = await run({ food_refs: BARE }, input === undefined ? BASE : { ...BASE, confidence: input });
    const op = (db.rpc.mock.calls.find((c) => c[0] === "apply_sync_op")?.[1] as
      { p_op: { payload: { items: { confidence: number | null }[] } } }).p_op;
    expect(op.payload.items[0].confidence).toBe(exp);
  });
});
describe("applyLogEntry — duplicate-fingerprint recording (finding #47)", () => {
  it("opens a duplicate_groups row and records the new entry", async () => {
    const { db } = await run({ food_refs: BARE });
    expect(db.inserted.some((i) => i.table === "duplicate_groups")).toBe(true);
    expect(db.inserted).toContainEqual(
      { table: "duplicate_group_members", row: { group_id: "duplicate_groups-new", entry_id: ENTRY_ID } });
  });
  it("adds a second matching entry to the SAME open group", async () => {
    const OTHER = "20000000-0000-4000-8000-000000000002";
    const fingerprint = toBytea(Buffer.from(await entryFingerprint({ localDate: "2026-09-11", slot: "meal-1",
      eatenAt: "2026-09-11T16:00:00.000Z", items: [{ canonicalFoodId: REF_A, grams: 100 }] }), "hex"));
    const { db } = await run({ food_refs: BARE, duplicate_groups: [{ id: "existing-group", fingerprint }] },
      BASE, { body: { entry_id: OTHER } });
    expect(db.inserted.some((i) => i.table === "duplicate_groups")).toBe(false);
    expect(db.inserted).toContainEqual({ table: "duplicate_group_members", row: { group_id: "existing-group", entry_id: OTHER } });
  });
});

describe("applyLogEntry — a rescanned label of an own food", () => {
  const label = { name: "Crackers", per100g: PER_100G, ingredientsText: "rice flour, oil, salt", allergenTags: [] };
  const tables = (userId: string): Record<string, Row[]> => ({
    food_refs: [{ id: "own-ref", kind: "user", user_food_id: "uf-1" }],
    user_foods: [{ id: "uf-1", user_id: userId, kind: "label_scan", name: "Crackers", brand: null, per_100g: PER_100G,
      ingredients_text: "rice flour, oil, salt", allergen_tags: [] }],
    constraint_profiles: [{ ...RULES, avoid_allergens: [], avoid_food_ref_ids: ["own-ref"] },
      { ...RULES, user_id: "u2", avoid_allergens: [], avoid_food_ref_ids: [] }],
  });
  const item = { id: ITEM_ID, seq: 0, food_ref_id: LABEL_FOOD_PLACEHOLDER_REF, qty: 1, unit: "whole", grams: 40 };
  const body = req([item], { method: "label", draft_id: DRAFT_ID, save_label_as_food: true });
  const rescan = async (userId: string) => {
    const db = fakeClient({ tables: tables(userId),
      rpc: { apply_sync_op: { status: "applied", rev: 1 }, get_or_create_food_ref: "own-ref" } });
    return { db, out: await applyLogEntry(db.client, userId, body, { labelFood: label }) };
  };

  it("marks the Avoid food in the first response, and only for the account that avoids it", async () => {
    const mine = await rescan("u1");
    expect(mine.db.inserted.some((i) => i.table === "user_foods")).toBe(false);
    expect(flg(mine.out)).toContainEqual({ path: "items.0", message: blk("avoid_list") });
    const other = await rescan("u2");
    expect(other.out).toMatchObject({ status: "ok" });
    expect(JSON.stringify(flg(other.out) ?? [])).not.toContain("avoid_list");
  });

  it("marks a newly saved food whose name the account avoids, and adds no other mark", async () => {
    const first = async (userId: string) => {
      const seeded = { ...tables(userId), food_refs: [{ id: "new-ref", kind: "user", user_food_id: "user_foods-new" }], user_foods: [] };
      const db = fakeClient({ tables: seeded, rpc: { apply_sync_op: { status: "applied", rev: 1 },
        // The database backfills a family-wide Avoid mark onto the ref it creates.
        get_or_create_food_ref: () => {
          if (userId === "u1") (seeded as Record<string, Row[]>).user_food_prefs = [{ food_ref_id: "new-ref", status: "avoid" }];
          return "new-ref";
        } } });
      return applyLogEntry(db.client, userId, body, { labelFood: label });
    };
    const mine = await first("u1");
    expect(mine).toMatchObject({ status: "ok", user_food_id: expect.any(String) });
    expect(flg(mine)).toContainEqual({ path: "items.0", message: blk("avoid_list") });
    expect(JSON.stringify(flg(await first("u2")) ?? [])).not.toContain("avoid_list");
  });
});
