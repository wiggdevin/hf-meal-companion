/** An Avoid mark reaches a scanned product through a mapped own food or a family-wide mark, not only its own ref. */
import { describe, expect, it } from "vitest";
import { resolveBarcode } from "@/lib/server/barcode";
import { barcodeDraft } from "@/lib/server/coach-attachments";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { fakeClient, type TableRows } from "./fake-client";
import { GTIN, NOW, REF_ID } from "./_helpers";

const MINE = "22222222-2222-4222-8222-222222222222";
const revision = {
  id: 34, catalog_food_id: 12, description: "Rice pouch", brand: "Acme", category: null, policy_categories: [],
  quality_class: "label", quality_flags: [], is_active: true,
  catalog_versions: { version_label: "off-2026-09-01", imported_at: "2026-09-01T00:00:00Z" },
  catalog_food_nutrients: [], catalog_portions: [],
  catalog_ingredients: [{ seq: 1, name: "rice", allergen_tags: [], raw_text: "Rice, water, salt." }],
};
const tables = (extra: TableRows = {}, avoidRefs: string[] = []): TableRows => ({
  catalog_barcodes: [{ gtin14: GTIN, catalog_food_id: 12, source: "off", published_at: "2026-09-01T00:00:00Z" }],
  catalog_food_revisions: [revision], catalog_barcode_lookups: [], food_refs: [{ id: REF_ID, catalog_food_id: 12, kind: "catalog" }],
  constraint_profiles: [{ user_id: "user-a", ...TEST_PROFILE, avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: avoidRefs }],
  ...extra,
});
const mapped = [{ user_id: "user-a", catalog_food_id: 12, deleted_at: null, food_refs: { id: MINE } }];
const family = (user_id: string) => [{ user_id, name_norm: "rice pouch", status: "avoid", rev: 1, favor_rev: null }];
const CASES: [string, TableRows, string[]][] = [
  ["a mapped own food on the account's avoid list", { user_foods: mapped }, [MINE]],
  ["a mapped own food with an Avoid preference", { user_foods: mapped, user_food_prefs: [{ user_id: "user-a", food_ref_id: MINE, status: "avoid" }] }, []],
  ["a family-wide Avoid mark with no preference row", { food_membership_revisions: family("user-a") }, []],
];
const client = (t: TableRows, unreadable: string[] = []) =>
  fakeClient(t, { get_or_create_food_ref: REF_ID, food_name_norm: "rice pouch" }, unreadable).client;
const scan = async (t: TableRows, unreadable: string[] = []) => {
  const res = await resolveBarcode(client(t, unreadable), client(t), "user-a", { gtin: GTIN }, { now: () => NOW });
  if (res.status !== "resolved") throw new Error(res.status);
  return res.match.policy;
};
const card = (t: TableRows, unreadable: string[] = []) => barcodeDraft(client(t, unreadable), "user-a",
  { kind: "barcode", gtin14: GTIN, revisionId: "34", foodRefId: REF_ID } as never);

describe("Avoid marks on a scanned product", () => {
  it.each(CASES)("blocks %s, on the scan and on the coach card", async (_l, extra, avoidRefs) => {
    expect(await scan(tables(extra, avoidRefs))).toMatchObject({ verdict: "blocked", reason: "avoid_list" });
    const { draft, policy } = await card(tables(extra, avoidRefs));
    expect(draft.match.policy).toMatchObject({ verdict: "blocked", reason: "avoid_list" });
    expect(policy).toMatchObject({ blocked: true, blockedItemIds: [REF_ID] });
  });

  it("ignores another account's marks", async () => {
    const other = tables({ user_foods: mapped, food_membership_revisions: family("user-b"),
      user_food_prefs: [{ user_id: "user-b", food_ref_id: MINE, status: "avoid" }] });
    expect((await scan(other)).verdict).toBe("allowed");
    expect((await card(other)).draft.match.policy.verdict).toBe("allowed");
  });

  it.each(["user_foods", "food_membership_revisions"])("clears nothing when %s cannot be read", async (table) => {
    expect((await scan(tables(), [table])).verdict).toBe("unverified");
    expect((await card(tables(), [table])).draft.match.policy.verdict).toBe("unverified");
  });
});
