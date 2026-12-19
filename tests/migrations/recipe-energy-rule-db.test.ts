/** W004 (A008): 20261230090400_recipe_energy_rule matches itemKcal & computeRecipeNutrients. */
import { readdirSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NutrientCode } from "@/lib/nutrients/codes";
import { itemKcal } from "@/lib/nutrients/energy";
import { computeRecipeNutrients, type Per100gByRef, type RecipeItemInput } from "@/lib/recipes/nutrients";
import { ENERGY_RULE_CASES, MEASURED_MACROS } from "@/tests/fixtures/energy-rule-cases";
import { hasPg, PG_BIN, startTempPg, type TempPg } from "./_pg-harness";
import { migPair, readMig } from "./_sql-read";

const UP_FILE = "20261230090400_recipe_energy_rule.sql";
const DOWN_FILE = "supabase/migrations/down/20261230090400_recipe_energy_rule.down.sql";
const LAST_FULL = "20261025090200_log_entries_title.sql";
const [UP, DOWN] = migPair(UP_FILE);
const lit = (v: unknown) => `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;
const ref = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const realRecipeBlock = () => {
  const t = readMig(LAST_FULL), s = t.indexOf("      with per_item as (");
  const e = t.indexOf("into v_per_serving, v_coverage;", s);
  if (s < 0 || e < 0) throw new Error(`recipe block not found in ${LAST_FULL}`);
  return t.slice(s, e + "into v_per_serving, v_coverage;".length);
};
const snapOf = (snap: Record<string, { amount: unknown }>) =>
  ({ ...Object.fromEntries(Object.entries(MEASURED_MACROS).map(([k, v]) => [k, { amount: v }])), ...snap });
const clientRecipe = (idxs: number[], grams: number, servings: number) => {
  const items: RecipeItemInput[] = idxs.map((i, seq) =>
    ({ seq: seq + 1, foodRefId: ref(i), qty: grams, unit: "g", grams, state: "raw" }));
  const per100g: Per100gByRef = Object.fromEntries(idxs.map((i) => [ref(i), Object.fromEntries(
    Object.entries(snapOf(ENERGY_RULE_CASES[i].snapshot)).map(([k, v]) => [k, v.amount])) as
      Record<NutrientCode, number | null>]));
  const r = computeRecipeNutrients(items, per100g, servings);
  return { energy: r.perServing.energy_kcal ?? null, coverage: r.coverage };
};

describe(`${UP_FILE} (static)`, () => {
  it("anchors on the last full _sync_upsert, refuses partial patches, and grants only service_role", () => {
    const dir = path.join(process.cwd(), "supabase/migrations");
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql") && x > LAST_FULL && x !== UP_FILE)) {
      const text = readMig(f);
      expect(text, f).not.toMatch(/create or replace function (public\.)?_sync_upsert/);
      expect(text, f).not.toContain("per_item");
    }
    expect(realRecipeBlock().split("from per_item cross join lateral jsonb_each(per_item.snap) kv),").length - 1).toBe(1);
    for (const s of ["anchor % occurs % times, expected once", "refusing a partial function",
      "revoke all on function public._snapshot_energy_kcal(jsonb) from public, anon, authenticated;"]) expect(UP).toContain(s);
    expect(UP).not.toMatch(/grant [^;]* to (authenticated|anon)/);
    expect(DOWN).toContain("drop function if exists public._snapshot_energy_kcal(jsonb);");
  });
});

describe.skipIf(!hasPg(PG_BIN))(`${UP_FILE} on a throwaway Postgres`, () => {
  let pg: TempPg;
  const serverRecipe = (revision: number, servings: number) => {
    const out = JSON.parse(pg.must(`select public._sync_upsert(null, 'recipes', null,` +
      ` ${lit({ revision, servings })}, 1);`)) as Record<string, number | null>;
    return { energy: out.energy_kcal ?? null, coverage: Number(out.coverage) };
  };
  const calcOnly = ENERGY_RULE_CASES.findIndex((c) => c.name.startsWith("calculated only"));
  beforeAll(() => {
    pg = startTempPg("recipe-energy-pg-", { prelude: `
      create role anon nologin; create role authenticated nologin; create role service_role nologin;
      create table recipe_items (recipe_revision_id bigint, food_ref_id uuid, grams numeric);
      create table test_snaps (ref uuid primary key, snap jsonb not null);
      create function public.compute_item_snapshot(p_food_ref_id uuid, p_grams numeric) returns jsonb
      language sql stable as $f$ select coalesce(jsonb_object_agg(kv.key, case when jsonb_typeof(kv.value->'amount')
        = 'number' then jsonb_build_object('amount', round((kv.value->>'amount')::numeric * p_grams / 100, 4))
        else kv.value end), '{}'::jsonb) from test_snaps s cross join lateral jsonb_each(s.snap) kv
        where s.ref = p_food_ref_id $f$;
      create function public._sync_upsert(p_user_id uuid, p_entity text, p_key text, p_payload jsonb, p_rev integer)
      returns jsonb language plpgsql security definer set search_path = public as $stub$
      declare v_revision_id bigint := (p_payload->>'revision')::bigint; v_items integer;
        v_servings numeric := (p_payload->>'servings')::numeric; v_per_serving jsonb; v_coverage numeric;
      begin select count(*) into v_items from recipe_items where recipe_revision_id = v_revision_id;
${realRecipeBlock()}
        return v_per_serving || jsonb_build_object('coverage', v_coverage); end $stub$;` });
    const snaps = ENERGY_RULE_CASES.map((c, i) => `('${ref(i)}', ${lit(snapOf(c.snapshot))})`);
    const items = ENERGY_RULE_CASES.flatMap((_, i) => [`(1, '${ref(i)}', 150)`, `(${10 + i}, '${ref(i)}', 100)`]);
    pg.must(`insert into test_snaps values ${snaps.join(", ")}; insert into recipe_items values ${items.join(", ")};`);
  }, 60_000);
  afterAll(() => pg?.stop());

  it("fixes calculated-only drop, matches TS twins on every case + whole recipe, and round-trips down", () => {
    expect(serverRecipe(10 + calcOnly, 1).energy).toBeNull();
    pg.mustApply(UP_FILE);
    pg.mustApply(UP_FILE);
    expect(pg.must("select count(*) from pg_proc where proname = '_snapshot_energy_kcal';")).toBe("1");
    ENERGY_RULE_CASES.forEach(({ name, snapshot, kcal }, i) => {
      const out = pg.must(`select public._snapshot_energy_kcal(${lit(snapshot)});`);
      expect(out === "" ? null : Number(out), name).toBe(itemKcal(snapshot));
      expect(out === "" ? null : Number(out), name).toBe(kcal);
      expect(serverRecipe(10 + i, 1), name).toEqual(clientRecipe([i], 100, 1));
    });
    expect(serverRecipe(1, 3)).toEqual({ ...clientRecipe(ENERGY_RULE_CASES.map((_, i) => i), 150, 3), coverage: 0.75 });
    pg.mustApply(DOWN_FILE);
    expect(pg.must("select count(*) from pg_proc where proname = '_snapshot_energy_kcal';")).toBe("0");
    expect(serverRecipe(10 + calcOnly, 1).energy).toBeNull();
    pg.mustApply(UP_FILE);
    expect(serverRecipe(10 + calcOnly, 1).energy).toBe(80);
  });
});
