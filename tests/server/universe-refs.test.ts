import { expect, it, vi } from "vitest";
import { dbFood } from "@/lib/food-db";
import { universeFoodRefs } from "@/lib/server/universe-refs";
import { type DbRow, makeFakeSupabase } from "./_helpers";
const SALMON = "salmon-atlantic-farmed-cooked";
const fdc = String(dbFood(SALMON)!.fdcId);
const fake = (rows: Record<string, DbRow[]>, fail = false) => {
  const rpc = vi.fn(async (_name: string, args: DbRow) =>
    ({ data: `00000000-0000-4000-8000-${String(args.p_catalog_food_id).padStart(12, "0")}`, error: null }));
  return { rpc, client: makeFakeSupabase(rows, {
    onQuery: fail ? () => ({ data: null, error: { code: "57014", message: "timeout" } }) : undefined, rpc,
  }) };
};
it("mints catalog ref for a universe row and returns active revision", async () => {
  const { client, rpc } = fake({
    catalog_foods: [{ id: 41, source: "fdc_sr_legacy", source_id: fdc }],
    catalog_food_revisions: [{ id: 900, catalog_food_id: 41, is_active: false },
      { id: 901, catalog_food_id: 41, is_active: true }],
  });
  expect(await universeFoodRefs(client, "u1", [`universe:${SALMON}`, "11111111-1111-4111-8111-111111111111"]))
    .toEqual({ [`universe:${SALMON}`]: { foodRefId: "00000000-0000-4000-8000-000000000041", catalogFoodRevisionId: 901 } });
  expect(rpc).toHaveBeenCalledWith("get_or_create_food_ref",
    { p_user_id: "u1", p_kind: "catalog", p_catalog_food_id: 41, p_user_food_id: null });
});
it("skips rows without catalog food/active revision and resolves nothing on error", async () => {
  const noActive = fake({ catalog_foods: [{ id: 41, source: "fdc_sr_legacy", source_id: fdc }],
    catalog_food_revisions: [{ id: 900, catalog_food_id: 41, is_active: false }] });
  expect(await universeFoodRefs(noActive.client, "u1", [`universe:${SALMON}`, "universe:not-a-bundled-food"])).toEqual({});
  await expect(universeFoodRefs(fake({}, true).client, "u1", [`universe:${SALMON}`])).resolves.toEqual({});
});
