import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, resetUser, runSql } from "../helpers/supabase";
import { BUILDERS as BASE_BUILDERS, type Fixture, type Row } from "./fixtures";
import { healthFixtures } from "./health-fixtures";
import { socialFixtures } from "./social-fixtures";
import { storeFixtures } from "./store-fixtures";
import manifest from "./table-ops.json";

const BUILDERS = { ...BASE_BUILDERS, ...storeFixtures, ...healthFixtures, ...socialFixtures };
export const OPS = ["select", "insert", "update", "delete"] as const;
export type Op = (typeof OPS)[number];
export type ProbeResult = { affected: number; error: string | null };
const owners = manifest as Record<string, { owner: "user_id" | { parent: string; fk: string } }>;
// No API role may delete these: clear/purge as database owner like account cascade.
const OWNER_DELETE = new Set(["coach_action_receipts", "taste_chip_receipts", "taste_chip_holds",
  "care_points_ledger", "care_inventory", "care_equipped", "care_purchase_receipts", "care_accolades", "care_messages", "support_message_log"]);
const [lit, admin] = [(v: unknown) => `'${String(v).replaceAll("'", "''")}'`, () => adminClient()];
const mustDb = async (p: PromiseLike<{ error: { message: string } | null }>, label: string) => {
  const { error } = await p;
  if (error) throw new Error(`${label}: ${error.message}`);
};
async function delIn(tables: readonly string[], userIds: string[]): Promise<void> {
  for (const t of tables) {
    if (OWNER_DELETE.has(t)) runSql(`delete from public.${t} where user_id in (${userIds.map(lit).join(", ")})`);
    else await mustDb(admin().from(t).delete().in("user_id", userIds), `purge ${t}`);
  }
}
export const build = (seedId: string, owner: string): Promise<Fixture> => {
  if (!BUILDERS[seedId]) throw new Error(`no builder for seed id ${seedId}`);
  return BUILDERS[seedId](owner);
};
export async function find(f: Fixture): Promise<Row | null> {
  const { data, error } = await admin().from(f.table).select("*").match(f.match).maybeSingle();
  if (error) throw new Error(`read ${f.table}: ${error.message}`);
  return data as Row | null;
}
export async function clear(f: Fixture): Promise<void> {
  const match = f.clear ?? f.match;
  if (OWNER_DELETE.has(f.table)) {
    runSql(`delete from public.${f.table} where ${Object.entries(match).map(([c, v]) => `${c} = ${lit(v)}`).join(" and ")}`);
  } else await mustDb(admin().from(f.table).delete().match(match), `clear ${f.table}`);
}
const seedFixture = async (f: Fixture) => { await clear(f); await mustDb(admin().from(f.table).insert(f.row), `seed ${f.table}`); };
export async function purge(userIds: string[]): Promise<void> {
  await delIn(["recipe_consumed_undo_requests", "recipe_consumed_slot_state", "recipe_plan_selections"], userIds);
  for (const id of userIds) await resetUser(id); // sequential: avoid deadlocks on cross-user refs
  await delIn(Object.entries(owners).filter(([, v]) => v.owner === "user_id").map(([t]) => t), userIds);
  await delIn(["recipe_plan_state", "account_rules_clock"], userIds);
}
export const seed = async (seedId: string, owner: string) => { const f = await build(seedId, owner); await seedFixture(f); return f; };
export async function probe(c: SupabaseClient, seedId: string, op: Op, owner: string, actor: string): Promise<ProbeResult> {
  const f = await build(seedId, owner);
  if (op === "insert") {
    await clear(f);
    const { error } = await c.from(f.table).insert(f.row);
    return { affected: (await find(f)) ? 1 : 0, error: error?.message ?? null };
  }
  await seedFixture(f);
  const before = await find(f);
  if (op === "select") {
    const cols = f.table === "agent_connectors" ? "id,label,endpoint" : "*"; // secret column is service-only
    const { data, error } = await c.from(f.table).select(cols).match(f.match);
    return { affected: data?.length ?? 0, error: error?.message ?? null };
  }
  const { error } = op === "update"
    ? await c.from(f.table).update(f.touch(actor)).match(f.match) : await c.from(f.table).delete().match(f.match);
  const after = await find(f);
  return { affected: (op === "update" ? JSON.stringify(after) !== JSON.stringify(before) : after === null) ? 1 : 0,
    error: error?.message ?? null };
}
export function accountSnapshot(owner: string): Record<string, unknown> {
  const selects = Object.keys(owners).sort().map((t) =>
    `select '${t}' as t, coalesce(json_agg(x order by x::text), '[]'::json) as rows `
    + `from public.${t} x where ${ownerPredicate(t, owner, "x")}`).join(" union all ");
  return JSON.parse(runSql(`select json_object_agg(t, rows) from (${selects}) s`));
}
export function ownerPredicate(table: string, owner: string, alias = table, depth = 0): string {
  const d = owners[table]?.owner;
  if (!d) throw new Error(`${table} is not in table-ops.json`);
  if (d === "user_id") return `${alias}.user_id = '${owner}'`;
  return `exists (select 1 from public.${d.parent} p${depth} where p${depth}.id = ${alias}.${d.fk} `
    + `and ${ownerPredicate(d.parent, owner, `p${depth}`, depth + 1)})`;
}
