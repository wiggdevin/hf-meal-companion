// Audit and repair same-name Eats/Avoid contradictions (U3/K3). Read-only unless --fix or --branch-check.
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeFoodName } from "@/lib/foods/normalize";
import { adminClient } from "@/lib/server/admin";
import { assertWriteTarget, projectRef, runCli } from "./_root-a-cli";
export { assertWriteTarget, projectRef };

type Contradiction = { user_id: string; name_norm: string; row_count: number; ref_ids: string[];
  kind: "conflict" | "partial"; eats_updated_at: string | null; avoid_updated_at: string | null };
export async function contradictions(admin: SupabaseClient): Promise<Contradiction[]> {
  const { data, error } = await admin.rpc("food_membership_contradictions", { p_user: null });
  if (error) throw new Error(`membership audit failed: ${error.message}`);
  return (data ?? []) as Contradiction[];
}
const ts = (v: string | null) => (v ? Date.parse(v) : -Infinity);
export async function fixContradictions(admin: SupabaseClient, rows: Contradiction[], now = Date.now): Promise<void> {
  const base = now();
  for (const [i, r] of rows.entries()) {
    const p_status = ts(r.avoid_updated_at) >= ts(r.eats_updated_at) ? "avoid" : "eats";
    const { error } = await admin.rpc("set_food_membership", {
      p_user: r.user_id, p_name_norm: normalizeFoodName(r.name_norm), p_status, p_note: null, p_rev: base + i });
    if (error) throw new Error(`membership repair failed for ${r.user_id}/${r.name_norm}: ${error.message}`);
  }
}
const printRows = (rows: Contradiction[]) => {
  for (const r of rows) console.log(JSON.stringify({ userId: r.user_id, name: r.name_norm, count: r.row_count,
    kind: r.kind, refIds: r.ref_ids, latest: { eats: r.eats_updated_at, avoid: r.avoid_updated_at } }));
  console.log(`food membership contradictions: ${rows.length}`);
};
async function branchCheck(admin: SupabaseClient): Promise<void> {
  if (!process.env.SUPABASE_URL) throw new Error("--branch-check needs SUPABASE_URL pointed at the current branch");
  const created = await admin.auth.admin.createUser({
    email: `food-membership-${crypto.randomUUID()}@example.invalid`, password: crypto.randomUUID(), email_confirm: true });
  if (created.error || !created.data.user) throw new Error(created.error?.message ?? "test user missing");
  const userId = created.data.user.id;
  try {
    const s = crypto.randomUUID().slice(0, 8);
    const foods = ["alpha", "alpha, raw", "beta", "beta, cooked", "gamma", "gamma, raw"].map((n) => ({
      id: crypto.randomUUID(), user_id: userId, name: `membership audit ${n.replace(",", ` ${s},`)}`,
      kind: "custom", per_100g: {}, allergen_tags: [] }));
    const refs = foods.map((f) => ({ id: crypto.randomUUID(), kind: "user", user_food_id: f.id }));
    const [old, rec] = ["2026-01-01T00:00:00.000Z", "2026-01-02T00:00:00.000Z"];
    const prefs = [[0, "eats", old], [1, "avoid", rec], [2, "eats", rec], [3, "avoid", old], [4, "eats", rec]]
      .map(([i, status, updated_at]) => ({ user_id: userId, food_ref_id: refs[i as number].id, status, updated_at }));
    for (const [t, rows] of [["user_foods", foods], ["food_refs", refs], ["user_food_prefs", prefs]] as const) {
      const { error } = await admin.from(t).insert(rows as never);
      if (error) throw new Error(error.message);
    }
    const seeded = (await contradictions(admin)).filter((r) => r.user_id === userId);
    if (seeded.length !== 3) throw new Error(`expected 3 seeded contradictions, found ${seeded.length}`);
    await fixContradictions(admin, seeded);
    const rem = (await contradictions(admin)).filter((r) => r.user_id === userId);
    if (rem.length) throw new Error(`expected 0 contradictions after --fix, found ${rem.length}`);
    console.log("food membership --branch-check: 3 seeded, 3 fixed, 0 remain");
  } finally {
    const rm = await admin.auth.admin.deleteUser(userId);
    if (rm.error) console.warn(`food membership branch-check cleanup failed: ${rm.error.message}`);
  }
}
export async function main(argv: string[]): Promise<void> {
  const unknown = argv.filter((a) => !["--fix", "--branch-check", "--production"].includes(a));
  if (unknown.length) throw new Error(`unknown argument: ${unknown.join(", ")}`);
  assertWriteTarget(argv, process.env.SUPABASE_URL);
  const admin = adminClient();
  if (argv.includes("--branch-check")) return branchCheck(admin);
  const rows = await contradictions(admin);
  printRows(rows);
  if (!argv.includes("--fix") || !rows.length) return;
  await fixContradictions(admin, rows);
  const remaining = await contradictions(admin);
  printRows(remaining);
  if (remaining.length) throw new Error(`${remaining.length} food membership contradictions remain`);
}
runCli(import.meta.url, main);
