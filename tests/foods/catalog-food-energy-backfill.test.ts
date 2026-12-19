import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ adminClient: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => mocks.adminClient() }));
const { main, parseArgs, planEnergyFixes, applyEnergyFixes } = await import("@/scripts/catalog-food-energy-backfill");
const OWNER = "00f069d2-0000-4000-8000-000000000000";
const row = (id: string, catalog_food_id: number, per_100g: Record<string, unknown>) => ({
  id, user_id: OWNER, name: `Food ${id}`, kind: "custom" as const, brand: null, ingredients_text: null,
  catalog_food_id, per_100g, allergen_tags: [], rev: 2,
});
const ROWS = [
  row("chicken", 1, { energy_kcal: 0, protein: 22.5, carbohydrate: 0, fat_total: 2.6 }),
  row("apple", 2, { energy_kcal: 52, protein: 0.3, carbohydrate: 13.8, fat_total: 0.2 }),
  row("water", 3, { energy_kcal: 0, protein: 0, carbohydrate: 0, fat_total: 0 }),
  row("gone", 4, { energy_kcal: 0, protein: 0, carbohydrate: 0, fat_total: 0 }),
];
const CATALOG = new Map<number, Record<string, number | null>>([
  [1, { energy_kcal_calc: 120, protein: 22.5, carbohydrate: null, fat_total: 2.6 }],
  [2, { energy_kcal: 52, protein: 0.3, carbohydrate: 13.8, fat_total: 0.2 }],
  [3, { energy_kcal: 0, protein: 0, carbohydrate: 0, fat_total: 0 }],
]);
afterEach(() => { vi.unstubAllEnvs(); mocks.adminClient.mockReset(); });

it("catalog-food-energy-backfill plans fixes, guards flags, writes sync ops, and stops on conflict", async () => {
  const { fixes, skipped } = planEnergyFixes(ROWS, CATALOG);
  expect([fixes.map((f) => [f.row.id, f.per100g, f.kcalPer100g]), skipped.map((s) => [s.row.id, s.reason])]).toEqual([
    [["chicken", { energy_kcal_calc: 120, protein: 22.5, fat_total: 2.6 }, 120]],
    [["water", "catalog_has_no_energy"], ["gone", "no_active_revision"]],
  ]);
  expect([parseArgs([]), parseArgs(["--user-id", OWNER, "--fix", "--production"])])
    .toEqual([{ userId: undefined, fix: false, production: false }, { userId: OWNER, fix: true, production: true }]);
  expect(() => parseArgs(["--user-id", "nope"])).toThrow(/uuid/);
  expect(() => parseArgs(["--force"])).toThrow(/unknown/);
  vi.stubEnv("SUPABASE_URL", "https://fivatgdpuenszxxnijpc.supabase.co");
  await expect(main(["--fix"])).rejects.toThrow(/without --production/);
  expect(mocks.adminClient).not.toHaveBeenCalled();
  const rpc = vi.fn(async () => ({ data: { status: "applied", rev: 3 }, error: null }));
  await applyEnergyFixes({ rpc } as never, fixes);
  expect(rpc).toHaveBeenCalledWith("apply_sync_op", { p_user_id: OWNER, p_op: expect.objectContaining({
    entity: "user_foods", entity_id: "chicken", kind: "update", base_rev: 2,
    payload: expect.objectContaining({ name: "Food chicken", catalog_food_id: 1, kind: "custom",
      per_100g: { energy_kcal_calc: 120, protein: 22.5, fat_total: 2.6 } }),
  }) });
  await expect(applyEnergyFixes({ rpc: async () => ({ data: { status: "conflict" }, error: null }) } as never, fixes))
    .rejects.toThrow(/refused/);
});
