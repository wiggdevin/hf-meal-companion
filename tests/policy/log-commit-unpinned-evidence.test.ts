/** ai-audit 2026-10-01: unpinned catalog log items still read their active revision's stored allergen evidence. */
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ENTRY_ID, fakeClient, ITEM_ID, REF_A, req } from "@/tests/helpers/log-fake-client";

const admin = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => admin.client as SupabaseClient }));
vi.mock("@/lib/foods/facets", async (orig) => ({
  ...(await orig<typeof import("@/lib/foods/facets")>()),
  readFacets: vi.fn(async () => Object.assign(new Map(), { errors: 0 })),
}));
const { applyLogEntry } = await import("@/lib/server/log");

describe("applyLogEntry — unpinned catalog item evidence", () => {
  it("marks both pinned and unpinned catalog items blocked from stored peanut evidence", async () => {
    for (const rev of [901, null]) {
      const fake = fakeClient({
        tables: {
          food_refs: [{ id: REF_A, kind: "catalog", user_food_id: null, catalog_food_id: 900 }],
          catalog_food_revisions: [{ id: 901, catalog_food_id: 900, is_active: true, description: "Granola bar",
            brand: null, category: "snack", policy_categories: [], prep_state: null, catalog_portions: [],
            catalog_ingredients: [{ seq: 1, name: "Oats", raw_text: "Oats, honey", allergen_tags: [] }] }],
          catalog_ingredients: [{ food_revision_id: 901, allergen_tags: [] }],
          food_allergen_evidence: [{ food_key: "catalog_revision:901", allergen: "peanut",
            level: "listed", label_complete: false }],
          constraint_profiles: [{ user_id: "u1", avoid_allergens: ["peanut"], avoid_food_ref_ids: [],
            banned_categories: [], conditions: [], custom_rules: [] }],
          log_entries: [{ id: ENTRY_ID, rev: 1 }],
        },
        rpc: { apply_sync_op: { status: "applied", rev: 1 } },
      });
      admin.client = fake.client;
      const out = await applyLogEntry(fake.client, "u1", req([{ id: ITEM_ID, seq: 0, food_ref_id: REF_A,
        qty: 1, unit: "g", grams: 100, food_revision_id: rev }]));
      expect(out).toMatchObject({ status: "ok", flagged: [{ path: "items.0", message: "blocked:allergen:peanut" }] });
    }
  });

  it.each([
    ["on the avoid list", { avoid: ["own-ref"], prefs: [] as Record<string, unknown>[] }],
    ["with an Avoid preference", { avoid: [] as string[], prefs: [{ user_id: "u1", food_ref_id: "own-ref", status: "avoid" }] }],
  ])("marks a catalog item whose mapped own food is %s, pinned or not", async (_l, mark) => {
    for (const rev of [901, null]) {
      const fake = fakeClient({
        tables: {
          food_refs: [{ id: REF_A, kind: "catalog", user_food_id: null, catalog_food_id: 900 }],
          user_foods: [{ id: "uf-9", user_id: "u1", catalog_food_id: 900, deleted_at: null, food_refs: { id: "own-ref" } }],
          user_food_prefs: mark.prefs,
          catalog_food_revisions: [{ id: 901, catalog_food_id: 900, is_active: true }],
          catalog_ingredients: [{ food_revision_id: 901, allergen_tags: [] }],
          constraint_profiles: [{ user_id: "u1", avoid_allergens: [], avoid_food_ref_ids: mark.avoid,
            banned_categories: [], conditions: [], custom_rules: [] }],
          log_entries: [{ id: ENTRY_ID, rev: 1 }],
        },
        rpc: { apply_sync_op: { status: "applied", rev: 1 } },
      });
      admin.client = fake.client;
      const out = await applyLogEntry(fake.client, "u1", req([{ id: ITEM_ID, seq: 0, food_ref_id: REF_A,
        qty: 1, unit: "g", grams: 100, food_revision_id: rev }]));
      expect((out as { flagged?: { message: string }[] }).flagged?.map((f) => f.message)).toContain("blocked:avoid_list");
    }
  });
});
