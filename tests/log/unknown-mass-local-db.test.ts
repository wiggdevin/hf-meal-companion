/** t17 gap 1 on local Postgres: rolled-back proof of unknown mass, rounding, energy coverage, checks & down migration. */
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { HAS_DB, pgEnvFromUrl } from "@/tests/helpers/supabase";

const DB_URL = process.env.SUPABASE_TEST_DB_URL ?? "";
const LOCAL_DB = HAS_DB && (() => {
  try { return ["127.0.0.1", "localhost"].includes(new URL(DB_URL).hostname); } catch { return false; }
})();
const id = (n: number) => `7a170000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [USER, FOOD, REF, ENTRY, ITEM_A, ITEM_B, CAT_REF, ENTRY_2, ITEM_C] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(id);
const DATE = "2099-11-02";
const POUCH = { energy_kcal: 78, protein: 2, carbohydrate: 14, fat_total: 1, not_a_code: 5, fiber_total: "x" };
const json = (items: Record<string, unknown>[]) => JSON.stringify({ eaten_at: `${DATE}T12:00:00Z`, tz: "UTC",
  local_date: DATE, slot: "meal-1", method: "search", note: null, media_ref: null, items }).replaceAll("'", "''");
const upsert = (e: string, items: Record<string, unknown>[], rev: number) =>
  `select _sync_upsert('${USER}', 'log_entries', '${e}', '${json(items)}'::jsonb, ${rev}) is not null as wrote \\gset`;
const badInsert = (tag: string, cols: string, vals: string, extraEx = "") => `
  begin
    insert into log_items (id, entry_id, seq, qty, unit, food_ref_id, grams, snapshot${cols})
      values (gen_random_uuid(), '${ENTRY}', ${vals});
    insert into t17_out values ('${tag}', '"accepted"');
  exception when check_violation then insert into t17_out values ('${tag}', '"refused"');${extraEx}
  end;`;

function run(): Map<string, unknown> {
  const syncCat = json([{ id: ITEM_B, seq: 1, qty: 1, unit: "slice", food_ref_id: CAT_REF,
    grams: null, per_unit: { energy_kcal: 9999 } }]);
  const script = `
\\set ON_ERROR_STOP 1
begin;
select to_regclass('public.daily_energy') is null as need_energy \\gset
\\if :need_energy
\\i supabase/migrations/20261210090000_daily_energy.sql
\\endif
select not exists (select 1 from information_schema.columns where table_schema = 'public'
  and table_name = 'log_items' and column_name = 'nutrition_partial') as need_partial \\gset
\\if :need_partial
\\i supabase/migrations/20261210090400_log_item_recipe_partial.sql
\\endif
\\i supabase/migrations/20261211090000_log_items_unknown_mass.sql
insert into auth.users (id, email) values ('${USER}', 't17-unknown-mass@meal-companion.test');
insert into user_foods (id, user_id, kind, name, per_100g, rev)
  values ('${FOOD}', '${USER}', 'custom', 'Pouch', '{}'::jsonb, 1);
insert into food_refs (id, kind, user_food_id) values ('${REF}', 'user', '${FOOD}');
insert into catalog_foods (id, source, source_id) values (-17017, 'test', 't17-catalog');
insert into food_refs (id, kind, catalog_food_id) values ('${CAT_REF}', 'catalog', -17017);
${upsert(ENTRY, [{ id: ITEM_A, seq: 1, qty: 2, unit: "pouch", food_ref_id: REF, grams: null, per_unit: POUCH },
  { id: ITEM_B, seq: 2, qty: 1, unit: "pouch", food_ref_id: REF, grams: null }], 1)}
select 'R|created|' || jsonb_agg(jsonb_build_object(
  'grams', grams, 'qty', qty, 'unit', unit, 'snapshot', snapshot) order by seq)::text
  from log_items where entry_id = '${ENTRY}';
select 'R|energy|' || to_jsonb(d)::text from daily_energy d where d.user_id = '${USER}';
${upsert(ENTRY, [{ id: ITEM_A, seq: 1, qty: 3, unit: "pouch", food_ref_id: REF, grams: null }], 2)}
select 'R|rescaled|' || jsonb_agg(snapshot order by seq)::text from log_items where entry_id = '${ENTRY}';
${upsert(ENTRY_2, [{ id: ITEM_C, seq: 1, qty: 0.25, unit: "scoop", food_ref_id: REF, grams: null,
  per_unit: { protein: 1.0001 } }], 1)}
select 'R|quarter|' || snapshot::text from log_items where id = '${ITEM_C}';
${upsert(ENTRY_2, [{ id: ITEM_C, seq: 1, qty: 0.5, unit: "scoop", food_ref_id: REF, grams: null }], 2)}
select 'R|half|' || snapshot::text from log_items where id = '${ITEM_C}';
${upsert(ENTRY_2, [{ id: ITEM_C, seq: 1, qty: 3, unit: "scoop", food_ref_id: REF, grams: null, per_unit: null }], 3)}
select 'R|three|' || snapshot::text from log_items where id = '${ITEM_C}';
select 'R|recompute_drops_inexact|' || recompute_unit_snapshot(
  '{"protein":{"amount":0.25,"basis":"per_unit"},"fat_total":{"amount":1,"basis":"per_100g","per_unit":2}}'::jsonb,
  2)::text;
delete from log_entries where id = '${ENTRY_2}';
select 'R|item_snapshot_null|' || compute_item_snapshot('${REF}', null)::text;
create temp table t17_out (tag text, val jsonb);
do $$ begin
${badInsert("catalog_null", ", food_revision_id", `9, 1, 'g', '${REF}', null, '{}', -1`,
    " when foreign_key_violation then insert into t17_out values ('catalog_null', '\"fk\"');")}
${badInsert("catalog_ref_null", "", `11, 1, 'slice', '${CAT_REF}', null, '{}'`)}
  begin
    perform _sync_upsert('${USER}', 'log_entries', '${ENTRY}', '${syncCat}'::jsonb, 3);
    insert into t17_out values ('catalog_ref_sync', '"accepted"');
  exception when check_violation then insert into t17_out values ('catalog_ref_sync', '"refused"');
  end;
${badInsert("zero_grams", "", `10, 1, 'g', '${REF}', 0, '{}'`)}
end $$;
select 'R|' || tag || '|' || val::text from t17_out;
delete from log_entries where id = '${ENTRY}';
\\i supabase/migrations/down/20261211090000_log_items_unknown_mass.down.sql
select 'R|down|' || jsonb_build_object(
  'nullable', (select is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'log_items' and column_name = 'grams'),
  'patched', position('compute_unit_snapshot' in
    pg_get_functiondef('public._sync_upsert(uuid,text,text,jsonb,integer)'::regprocedure)) > 0)::text;
rollback;
`;
  try {
    const out = execFileSync("psql", ["-X", "-q", "-At"], { input: script, encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...pgEnvFromUrl(DB_URL) } });
    return new Map(out.split("\n").filter((l) => l.includes("R|")).map((l) => {
      const [, tag, ...rest] = l.slice(l.indexOf("R|")).split("|");
      return [tag, JSON.parse(rest.join("|"))];
    }));
  } catch (e) {
    throw new Error(`psql failed: ${(e as { stderr?: string }).stderr ?? ""}`);
  }
}

describe.skipIf(!LOCAL_DB)("log_items with an unknown mass on a local test database", () => {
  it("stores grams null, per-unit nutrients or {}, unknown energy, and rolls back cleanly", () => {
    const r = run();
    const created = r.get("created") as { grams: number | null; qty: number; unit: string;
      snapshot: Record<string, { amount: number | null; basis: string; unit: string }> }[];
    const [rescaled] = r.get("rescaled") as Record<string, { amount: number }>[];
    const p = (tag: string) => (r.get(tag) as Record<string, { amount: number; per_unit: number }>).protein;
    expect([created.map((i) => [i.grams, i.qty, i.unit]), Object.keys(created[0].snapshot).sort(),
      created[0].snapshot.protein.amount, created[1].snapshot]).toEqual([
      [[null, 2, "pouch"], [null, 1, "pouch"]], ["carbohydrate", "energy_kcal", "fat_total", "protein"], 4, {}]);
    expect(created[0].snapshot.energy_kcal).toMatchObject({ amount: 156, basis: "per_unit", unit: "kcal" });
    expect(r.get("energy")).toMatchObject({ local_date: DATE, amount: 156, items_with_value: 1, items_total: 2, coverage: 0.5 });
    expect([rescaled.energy_kcal.amount, rescaled.carbohydrate.amount]).toEqual([234, 42]);
    expect(rescaled.protein).toMatchObject({ amount: 6, per_unit: 2, basis: "per_unit" });
    expect([p("quarter"), p("half"), p("three")]).toEqual([
      expect.objectContaining({ amount: 0.25, per_unit: 1.0001 }),
      expect.objectContaining({ amount: 0.5001, per_unit: 1.0001 }),
      expect.objectContaining({ amount: 3.0003, per_unit: 1.0001 }),
    ]);
    expect([r.get("recompute_drops_inexact"), r.get("item_snapshot_null"), r.get("catalog_null"),
      r.get("zero_grams"), r.get("catalog_ref_null"), r.get("catalog_ref_sync"), r.get("down")])
      .toEqual([{}, {}, "refused", "accepted", "refused", "refused", { nullable: "NO", patched: false }]);
  });
});
