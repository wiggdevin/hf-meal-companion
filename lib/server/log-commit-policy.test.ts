// Phase 13 slice 2 follow-ups: label commit strict completeness check and idempotent retry.
import { describe, expect, it, vi } from "vitest";
import { DRAFT_ID, ENTRY_ID, fakeClient, ITEM_ID, PER_100G, req, type Row } from "@/tests/helpers/log-fake-client";
import type { CommitResult } from "@/lib/log-commit-client";
import { outcomeFor } from "@/lib/log/outcome";
import { LABEL_FOOD_PLACEHOLDER_REF } from "./log-label-food";
import { RULES_UNREADABLE_MESSAGE } from "@/lib/coach/log-policy";
import { applyLogEntry } from "./log";

const UNREAD = { path: "items.0", message: RULES_UNREADABLE_MESSAGE };
const PEANUT = { avoid_allergens: ["peanut"] };
const PREG = { avoid_allergens: [], conditions: ["pregnant"] };
const DUP = { status: "duplicate" };
const LABEL_ITEM = { id: ITEM_ID, seq: 0, food_ref_id: LABEL_FOOD_PLACEHOLDER_REF, qty: 1, unit: "whole", grams: 90 };
vi.mock("@/lib/server/admin", () => ({ adminClient: () => { throw new Error("no admin client in this test"); } }));
const labelDb = (profile: Row, applied: unknown = { status: "applied", rev: 1 },
  stored: { tags: string[]; text: string; name?: string } | null = null) => fakeClient({
  tables: {
    food_refs: [{ id: "ref-for-label", kind: "user", user_food_id: "user_foods-new" }],
    constraint_profiles: [{ user_id: "u1", avoid_food_ref_ids: [], banned_categories: [], custom_rules: [], ...profile }],
    log_entries: [{ id: ENTRY_ID, rev: 1 }],
    log_items: stored ? [{ ...LABEL_ITEM, entry_id: ENTRY_ID, food_ref_id: "ref-for-label" }] : [],
    user_foods: stored ? [{ id: "user_foods-new", name: stored.name ?? "Trail mix", kind: "label_scan",
      allergen_tags: stored.tags, ingredients_text: stored.text }] : [],
  },
  rpc: { apply_sync_op: applied, get_or_create_food_ref: "ref-for-label" },
});
const commit = async (db: ReturnType<typeof labelDb>, label: Row) => {
  const out = await applyLogEntry(db.client, "u1", req([{ ...LABEL_ITEM }],
    { method: "label", draft_id: DRAFT_ID, save_label_as_food: true }),
  { labelFood: { per100g: PER_100G, allergenTags: [], ...label } });
  expect(out).toMatchObject({ status: "ok" });
  return (out as { flagged?: { path: string; message: string }[] }).flagged;
};
const TUNA = [{ path: "items.0", message: expect.stringMatching(/^unverified:tuna_mercury:/) }, UNREAD];
describe("applyLogEntry — label commit strict completeness check", () => {
  it.each([
    ["incomplete list unverified", PEANUT, "Crackers", "Water, sugar",
      [{ path: "items.0", message: "unverified:allergen:peanut" }, UNREAD]],
    ["complete verbatim list cleared", PEANUT, "Crackers", "Water, sugar, salt.", [UNREAD]],
    ["product NAMED tuna unverified for pregnancy", PREG, "Canned tuna", "Water, sugar, salt.", TUNA],
  ])("%s", async (_l, profile, name, ingredientsText, exp) => {
    expect(await commit(labelDb(profile), { name, ingredientsText })).toEqual(exp);
  });
});
describe("applyLogEntry — idempotent retry keeps the allergen mark", () => {
  it("returns same flagged entries on duplicate branch and sheet reports it", async () => {
    const label = { name: "Trail mix", ingredientsText: "peanuts, raisins, almonds" };
    const first = await commit(labelDb(PEANUT), label);
    const retry = await commit(labelDb(PEANUT, DUP, { tags: ["peanut"], text: label.ingredientsText }), label);
    expect(first).toEqual([{ path: "items.0", message: "blocked:allergen:peanut" }]);
    expect(retry).toEqual(first);
    expect(outcomeFor({ status: "ok", entry_id: ENTRY_ID, rev: 1, items: [], totals: {}, flagged: retry } as unknown as
      CommitResult).message).toBe("Logged, and marked off-plan for your rules: peanut.");
  });
  it("judges the STORED row on a retry, never the retry body", async () => {
    const retry = await commit(labelDb(PEANUT, DUP, { tags: ["peanut"], text: "peanuts, raisins, almonds" }),
      { name: "Crackers", ingredientsText: "Water, sugar, salt." });
    expect(retry).toEqual([{ path: "items.0", message: "blocked:allergen:peanut" }]);
  });
  it("keeps the stored label's tuna mark when facet evidence is unavailable", async () => {
    const label = { name: "Canned tuna", ingredientsText: "Water, salt." };
    expect(await commit(labelDb(PREG, DUP, { tags: [], text: label.ingredientsText, name: label.name }), label)).toEqual(TUNA);
  });
});
describe("applyLogEntry — stored label-scan food never gets whole-food clearance (F2)", () => {
  it("stays unverified for avoided allergen even with plain name and no brand", async () => {
    const REF = "30000000-0000-4000-8000-0000000000aa";
    const db = fakeClient({ tables: {
      food_refs: [{ id: REF, kind: "user", user_food_id: "user_foods-new" }],
      constraint_profiles: [{ user_id: "u1", avoid_allergens: ["dairy"], avoid_food_ref_ids: [],
        banned_categories: [], custom_rules: [] }],
      log_entries: [{ id: ENTRY_ID, rev: 1 }],
      user_foods: [{ id: "user_foods-new", name: "Chicken breast", brand: null,
        kind: "label_scan", allergen_tags: [], ingredients_text: null }],
    }, rpc: { apply_sync_op: { status: "applied", rev: 1 } } });
    expect(await applyLogEntry(db.client, "u1", req([{ id: ITEM_ID, seq: 0, food_ref_id: REF, qty: 1, unit: "whole", grams: 90 }])))
      .toMatchObject({ status: "ok", flagged: [{ path: "items.0", message: "unverified:allergen:dairy" }, UNREAD] });
  });
});
