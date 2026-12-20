// W004 (A154): repair catalog-linked custom user_foods storing unmeasured energy_kcal as 0.
import type { SupabaseClient } from "@supabase/supabase-js";
import { ACCOUNT_FOOD_CODES, accountFoodKcalPer100g, accountFoodPer100g,
  type AccountFoodPer100g } from "@/lib/catalog/account-food-nutrients";
import { adminClient } from "@/lib/server/admin";
import { applySyncOp, assertWriteTarget, parseRepairArgs, readAllPages, readChunks, runCli } from "./_root-a-cli";

export const PAGE = 500;
export type Args = { userId?: string; fix: boolean; production: boolean };
export type FoodRow = { id: string; user_id: string; name: string; kind: string; brand: string | null;
  ingredients_text: string | null; catalog_food_id: number; per_100g: Record<string, unknown> | null;
  allergen_tags: string[] | null; rev: number };
export type CatalogEnergy = Map<number, Record<string, number | null>>;
export type EnergyFix = { row: FoodRow; per100g: AccountFoodPer100g; kcalPer100g: number };
export type EnergySkip = { row: FoodRow; reason: "no_active_revision" | "catalog_has_no_energy" };
export const parseArgs = (argv: readonly string[]): Args => {
  const { userId, fix, production } = parseRepairArgs(argv);
  return { userId, fix, production };
};
const storedZero = (row: FoodRow) => row.per_100g?.energy_kcal === 0;
export function planEnergyFixes(rows: readonly FoodRow[], catalog: CatalogEnergy): { fixes: EnergyFix[]; skipped: EnergySkip[] } {
  const [fixes, skipped]: [EnergyFix[], EnergySkip[]] = [[], []];
  for (const row of rows) {
    if (!storedZero(row)) continue;
    const amounts = catalog.get(row.catalog_food_id);
    if (!amounts) { skipped.push({ row, reason: "no_active_revision" }); continue; }
    const per100g = accountFoodPer100g(Object.fromEntries(Object.entries(amounts).map(([c, amount]) => [c, { amount }])));
    const kcalPer100g = accountFoodKcalPer100g(per100g);
    if (kcalPer100g === null || kcalPer100g <= 0) skipped.push({ row, reason: "catalog_has_no_energy" });
    else fixes.push({ row, per100g, kcalPer100g });
  }
  return { fixes, skipped };
}
export const loadFoodRows = (admin: SupabaseClient, userId?: string): Promise<FoodRow[]> =>
  readAllPages<FoodRow>(PAGE, (f, t) => {
    const q = admin.from("user_foods")
      .select("id,user_id,name,kind,brand,ingredients_text,catalog_food_id,per_100g,allergen_tags,rev")
      .eq("kind", "custom").not("catalog_food_id", "is", null).is("deleted_at", null);
    return (userId ? q.eq("user_id", userId) : q).order("id").range(f, t);
  });
export async function loadCatalogEnergy(admin: SupabaseClient, rows: readonly FoodRow[]): Promise<CatalogEnergy> {
  const revs = await readChunks([...new Set(rows.filter(storedZero).map((r) => r.catalog_food_id))], 200, "catalog_food_revisions",
    (ids) => admin.from("catalog_food_revisions").select("id,catalog_food_id").in("catalog_food_id", ids).eq("is_active", true));
  const revToFood = new Map(revs.map((r) => [r.id as number, r.catalog_food_id as number]));
  const out: CatalogEnergy = new Map([...revToFood.values()].map((id) => [id, {}]));
  const nuts = await readChunks([...revToFood.keys()], 200, "catalog_food_nutrients", (ids) =>
    admin.from("catalog_food_nutrients").select("food_revision_id,nutrient_code,amount_per_100g")
      .in("food_revision_id", ids).in("nutrient_code", [...ACCOUNT_FOOD_CODES]));
  for (const n of nuts) {
    const food = revToFood.get(n.food_revision_id as number);
    if (food !== undefined) out.get(food)![n.nutrient_code as string] = n.amount_per_100g === null ? null : Number(n.amount_per_100g);
  }
  return out;
}
export async function applyEnergyFixes(admin: SupabaseClient, fixes: readonly EnergyFix[]): Promise<void> {
  for (const { row, per100g } of fixes) {
    const { rev, ...payload } = row;
    await applySyncOp(admin, row.user_id, { entity: "user_foods", entity_id: row.id, base_rev: rev,
      payload: { ...payload, per_100g: per100g } }, `energy repair for ${row.user_id}/${row.id}`);
  }
}
export async function main(argv: string[]): Promise<void> {
  const args = parseArgs(argv);
  assertWriteTarget(argv.filter((a) => a === "--fix" || a === "--production"),
    process.env.SUPABASE_URL ?? process.env.SUPABASE_TEST_URL);
  const admin = adminClient();
  const load = async () => {
    const rows = await loadFoodRows(admin, args.userId);
    return { rows, ...planEnergyFixes(rows, await loadCatalogEnergy(admin, rows)) };
  };
  const before = await load();
  for (const f of before.fixes) console.log(JSON.stringify({ userId: f.row.user_id, foodId: f.row.id,
    name: f.row.name, catalogFoodId: f.row.catalog_food_id, stored: f.row.per_100g, repaired: f.per100g }));
  for (const s of before.skipped) console.log(JSON.stringify({ userId: s.row.user_id, foodId: s.row.id,
    name: s.row.name, catalogFoodId: s.row.catalog_food_id, skipped: s.reason }));
  console.log(`catalog-linked foods checked: ${before.rows.length}, zero-energy to repair: ${before.fixes.length}, `
    + `skipped: ${before.skipped.length}`);
  if (!args.fix) {
    if (before.fixes.length) console.log("read-only: pass --fix (and --production on production) to repair");
    return;
  }
  await applyEnergyFixes(admin, before.fixes);
  if ((await load()).fixes.length) throw new Error("after repair rows still store 0 kcal");
  console.log(`repaired: ${before.fixes.length}; verified: 0 repairable rows remain`);
}
runCli(import.meta.url, main);
