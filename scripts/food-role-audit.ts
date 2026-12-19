// Audit and repair user_food_prefs.role mismatches against lib/foods/role.ts (read-only by default).
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FoodRole } from "@/lib/foods";
import { judgeFoodRole, type RoleSource } from "@/lib/foods/role";
import { adminClient } from "@/lib/server/admin";
import { applySyncOp, assertWriteTarget, parseRepairArgs, readAllPages, readChunks, runCli } from "./_root-a-cli";

export const PAGE = 500;
export type Args = { userId?: string; includeCalorieCalls: boolean; fix: boolean; production: boolean };
export type PrefRow = { user_id: string; food_ref_id: string; status: string; role: string | null;
  no_cook: boolean | null; note: string | null; rev: number };
export type RoleRow = PrefRow & { name: string; per_100g: Record<string, unknown> | null };
export type RoleFix = { row: RoleRow; from: string; to: FoodRole; source: RoleSource };
export const parseArgs = (argv: readonly string[]): Args => {
  const { userId, fix, production, flags } = parseRepairArgs(argv, ["--include-calorie-calls"]);
  return { userId, includeCalorieCalls: flags.has("--include-calorie-calls"), fix, production };
};
const g = (p: Record<string, unknown> | null, k: string) => {
  const v = Number(p?.[k]);
  return Number.isFinite(v) && v > 0 ? v : 0;
};
export const planRoleFixes = (rows: readonly RoleRow[], includeCalorieCalls = false): RoleFix[] => rows.flatMap((row) => {
  if (row.role !== "protein" && row.role !== "carb" && row.role !== "fat") return [];
  const j = judgeFoodRole(row.name, { protein: g(row.per_100g, "protein"),
    carbs: g(row.per_100g, "carbohydrate"), fat: g(row.per_100g, "fat_total") });
  return !j || j.role === row.role || (j.source === "calories" && !includeCalorieCalls)
    ? [] : [{ row, from: row.role, to: j.role, source: j.source }];
});
export const loadPrefRows = (admin: SupabaseClient, userId?: string): Promise<PrefRow[]> =>
  readAllPages<PrefRow>(PAGE, (f, t) => {
    const q = admin.from("user_food_prefs").select("user_id,food_ref_id,status,role,no_cook,note,rev").in("status", ["eats", "avoid"]);
    return (userId ? q.eq("user_id", userId) : q).order("user_id").order("food_ref_id").range(f, t);
  });
export async function loadRoleRows(admin: SupabaseClient, userId?: string): Promise<RoleRow[]> {
  const prefs = await loadPrefRows(admin, userId);
  const refs = await readChunks(prefs.map((r) => r.food_ref_id), 200, "food_refs", (ids) =>
    admin.from("food_refs").select("id,kind,user_food_id").in("id", ids).eq("kind", "user"));
  const refFood = new Map(refs.filter((r) => r.user_food_id).map((r) => [r.id as string, r.user_food_id as string]));
  const rows = await readChunks([...new Set(refFood.values())], 200, "user_foods", (ids) =>
    admin.from("user_foods").select("id,name,per_100g").in("id", ids).is("deleted_at", null));
  const foods = new Map(rows.map((f) => [f.id as string, f as { name: string; per_100g: Record<string, unknown> | null }]));
  return prefs.flatMap((row) => {
    const food = foods.get(refFood.get(row.food_ref_id) ?? "");
    return food ? [{ ...row, name: food.name, per_100g: food.per_100g }] : [];
  });
}
export async function applyRoleFixes(admin: SupabaseClient, fixes: readonly RoleFix[]): Promise<void> {
  for (const { row, to } of fixes) await applySyncOp(admin, row.user_id, {
    entity: "user_food_prefs", entity_id: row.food_ref_id, base_rev: row.rev,
    payload: { food_ref_id: row.food_ref_id, status: row.status, role: to, no_cook: row.no_cook ?? false, note: row.note ?? null },
  }, `role repair for ${row.user_id}/${row.name}`);
}
export async function main(argv: string[]): Promise<void> {
  const args = parseArgs(argv);
  assertWriteTarget(argv.filter((a) => a === "--fix" || a === "--production"),
    process.env.SUPABASE_URL ?? process.env.SUPABASE_TEST_URL);
  const admin = adminClient();
  const rows = await loadRoleRows(admin, args.userId);
  const fixes = planRoleFixes(rows, args.includeCalorieCalls);
  for (const f of fixes) console.log(JSON.stringify({ userId: f.row.user_id, name: f.row.name,
    status: f.row.status, stored: f.from, rule: f.to, by: f.source }));
  console.log(`food roles checked: ${rows.length}, mismatched: ${fixes.length}`);
  if (!args.fix) return void (fixes.length && console.log("read-only: pass --fix (and --production on production) to repair"));
  await applyRoleFixes(admin, fixes);
  const after = planRoleFixes(await loadRoleRows(admin, args.userId), args.includeCalorieCalls);
  if (after.length) throw new Error(`after repair ${after.length} roles still disagree`);
  console.log(`repaired: ${fixes.length}; verified: 0 mismatches remain`);
}
runCli(import.meta.url, main);
