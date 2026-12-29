import { expect, it } from "vitest";
import { barcodeDraft } from "@/lib/server/coach-attachments";
import { makeQueryBuilder } from "./_helpers";
import { deferred, flush } from "./_ports_helpers";
const REVISION = {
  id: 70, catalog_food_id: 7, description: "Chicken, breast, roasted", brand: null,
  category: "Poultry Products", policy_categories: [], quality_class: "analytical",
  quality_flags: [], catalog_versions: { version_label: "fdc-2026-09" }, catalog_food_nutrients: [],
  catalog_portions: [], catalog_ingredients: [{ seq: 1, name: "chicken", allergen_tags: [], raw_text: "Chicken." }],
};
it("barcodeDraft issues barcode, ref, pref, profile and allergen reads in one wave", async () => {
  const tables = ["catalog_barcodes", "food_refs", "user_food_prefs", "constraint_profiles",
    "food_allergen_evidence", "user_allergen_checks", "user_foods", "food_name_norm"];
  const calls: string[] = [];
  const src = Object.fromEntries(tables.map((t) => [t, deferred()]));
  const client = { from: (t: string) => {
    if (t !== "catalog_food_revisions") calls.push(t);
    return makeQueryBuilder(() => (t === "catalog_food_revisions" ? { data: REVISION, error: null } : src[t].promise), t);
  }, rpc: (name: string) => { calls.push(name); return src[name].promise; } } as never;
  const pending = barcodeDraft(client, "u1",
    { kind: "barcode", gtin14: "00000000000000", revisionId: "70", foodRefId: "ref-1" } as never);
  await flush();
  for (const t of tables) expect(calls, `${t} must be issued before any waved read resolves`).toContain(t);
  src.catalog_barcodes.resolve({ data: { catalog_food_id: 7, source: "fdc_sr_legacy" }, error: null });
  src.food_refs.resolve({ data: { id: "ref-1", catalog_food_id: 7 }, error: null });
  for (const t of ["user_food_prefs", "constraint_profiles"]) src[t].resolve({ data: null, error: null });
  src.food_name_norm.resolve({ data: null, error: null });
  for (const t of ["food_allergen_evidence", "user_allergen_checks", "user_foods"]) src[t].resolve({ data: [], error: null });
  expect((await pending).draft).toMatchObject({ status: "resolved", match: { foodRefId: "ref-1" } });
});
