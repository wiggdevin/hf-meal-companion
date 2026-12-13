// Static replay and optional live-Postgres checks on
// `20270119090000_jados_shopping_meal_diners_and_purchase_form.sql` and its down file.
// Replays every migration that defines or patches `public.recipe_accept_preview(uuid,uuid,boolean)`
// in timestamp order, verifies anchors, security/grants and down byte-for-byte restoration, and
// runs live SQL checks against Postgres when SUPABASE_TEST_DB_URL is available.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";

const root = process.cwd();
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const ORIGINAL = read("supabase/migrations/20261128090000_recipe_plan_accept.sql");
const KEEPS = read("supabase/migrations/20261209090300_recipe_accept_keeps_selection.sql");
const UNKNOWN_STOCK = read("supabase/migrations/20261231100000_recipe_accept_unknown_need_stock.sql");
const GLOBAL_CLOCK = read("supabase/migrations/20270105110100_recipe_catalog_global_clock.sql");
const PANTRY = read("supabase/migrations/20270115090000_jados_pantry_freshness.sql");
const UP = read("supabase/migrations/20270119090000_jados_shopping_meal_diners_and_purchase_form.sql");
const DOWN = read("supabase/migrations/down/20270119090000_jados_shopping_meal_diners_and_purchase_form.down.sql");

function literals(sql: string, name: string): string[] {
  const start = sql.indexOf(`${name} text[] := array[`);
  const end = sql.indexOf("];", start);
  return [...sql.slice(start, end).matchAll(/'((?:[^']|'')*)'/g)]
    .map((match) => match[1].replaceAll("''", "'"));
}

const occurrences = (text: string, part: string) => text.split(part).length - 1;

function patchArray(body: string, sql: string): string {
  const anchors = literals(sql, "anchors");
  const replacements = literals(sql, "replacements");
  anchors.forEach((anchor, index) => {
    expect(occurrences(body, anchor)).toBe(1);
    body = body.replace(anchor, replacements[index]);
  });
  return body;
}

function patchSingle(body: string, sql: string): string {
  const anchor = /anchor text := \$a\$([\s\S]*?)\$a\$;/.exec(sql)?.[1];
  const patched = /patched text := \$a\$([\s\S]*?)\$a\$;/.exec(sql)?.[1];
  expect(anchor).toBeTruthy();
  expect(patched).toBeTruthy();
  expect(occurrences(body, anchor!)).toBe(1);
  return body.replace(anchor!, patched!);
}

/** The body Postgres holds right before `20270119090000_jados_shopping_meal_diners_and_purchase_form.sql`. */
function priorBody(): string {
  const start = ORIGINAL.indexOf("create function public.recipe_accept_preview(");
  const open = ORIGINAL.indexOf("$$", start) + 2;
  let body = ORIGINAL.slice(open, ORIGINAL.indexOf("$$;", open));
  body = patchArray(body, KEEPS);
  body = patchArray(body, UNKNOWN_STOCK);
  body = patchSingle(body, GLOBAL_CLOCK);
  body = patchArray(body, PANTRY);
  return body;
}

describe("20270119090000_jados_shopping_meal_diners_and_purchase_form.sql (static replay)", () => {
  const anchors = literals(UP, "anchors");
  const replacements = literals(UP, "replacements");

  it("patches recipe_accept_preview at exact anchors with idempotency, search_path and matching grants", () => {
    expect(anchors).toHaveLength(5);
    expect(replacements).toHaveLength(5);
    const body = priorBody();
    for (const anchor of anchors) expect(occurrences(body, anchor)).toBe(1);
    expect(body).not.toContain("JD-009 (JADOS 04a)");
    expect(UP).toContain("if position('JD-009 (JADOS 04a)' in definition) > 0 then");
    expect(UP).toContain("set local lock_timeout = '3s';");
    expect(UP).toContain("revoke all on function public.shopping_meal_people_valid(jsonb) from public, anon;");
    expect(UP).toContain("grant execute on function public.shopping_meal_people_valid(jsonb) to authenticated, service_role;");
    expect(UP).toContain("revoke all on function public._shopping_is_plain_tap_water(text) from public, anon, authenticated;");
    expect(UP).toContain("revoke all on function public._shopping_purchase_state(text, text, numeric, text) from public, anon, authenticated;");
    expect(UP).toContain("revoke all on function public._shopping_purchase_name(text, text, numeric, text) from public, anon, authenticated;");
    expect(UP).toContain("revoke all on function public.recipe_accept_preview(uuid,uuid,boolean) from public, anon;");
    expect(UP).toContain("grant execute on function public.recipe_accept_preview(uuid,uuid,boolean) to authenticated;");
  });

  it("wires JD-009 per-meal diners and JD-012 tap-water/cooked-food rules while preserving prior markers", () => {
    const body = patchArray(priorBody(), UP);
    expect(body).toContain("JD-009 (JADOS 04a)");
    expect(body).toContain("v_period.meal_people");
    expect(body).toContain("JD-012 (JADOS 04a)");
    expect(body).toContain("where not public._shopping_is_plain_tap_water(i.name)");
    expect(body).toContain("public._shopping_purchase_state(i.name,i.state,i.purchase_grams,i.purchase_conversion_status)");
    expect(body).toContain("public._shopping_purchase_name(i.name,i.state,i.purchase_grams,i.purchase_conversion_status)");
    // Prior migration markers stay intact.
    expect(body).toContain("JD-005 (JADOS 04)");
    expect(body).toContain("W024 (audit A049)");
    expect(body).toContain("kept selection changed");
    expect(body).toContain("W072");
  });

  it("down restores the previous recipe_accept_preview body byte for byte and guards meal_people data loss", () => {
    expect(literals(DOWN, "anchors")).toEqual(anchors);
    expect(literals(DOWN, "replacements")).toEqual(replacements);
    let body = patchArray(priorBody(), UP);
    replacements.forEach((replacement, index) => {
      expect(occurrences(body, replacement)).toBe(1);
      body = body.replace(replacement, anchors[index]);
    });
    expect(body).toBe(priorBody());
    expect(DOWN).toContain("if position('JD-009 (JADOS 04a)' in definition) = 0 then return; end if;");
    expect(DOWN).toContain("app.allow_down_data_loss");
    expect(DOWN).toContain("grant execute on function public.recipe_accept_preview(uuid,uuid,boolean) to authenticated;");
  });
});

const A = "a0000000-0000-4000-8000-0000000009d9";

describe.skipIf(!HAS_DB)("20270119090000_jados_shopping_meal_diners_and_purchase_form.sql (Postgres, rolled back)", () => {
  const already = () => runSql(`select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'shopping_periods' and column_name = 'meal_people';`) !== "0";

  function seeded(...statements: string[]): string[] {
    const sql = [
      "begin;",
      already() ? "" : UP,
      `insert into auth.users (id, email) values ('${A}', 'jd009-a@meal-companion.test');`,
      "create temp table r (v text) on commit drop;",
      ...statements,
      "select 'R:' || v from r;",
      "rollback;",
    ].join("\n");
    return runSql(sql).split("\n").filter((line) => line.startsWith("R:")).map((line) => line.slice(2));
  }

  const record = (expr: string) => `insert into r select (${expr})::text;`;
  const insertPeriod = (mealPeople: string) => `insert into public.shopping_periods
    (user_id, start_date, end_date, timezone, people, meal_people, mode, effort, variety)
    values ('${A}', '2026-12-14', '2026-12-20', 'UTC', 2, ${mealPeople}, 'balanced', 'standard', 'balanced');`;
  const attempt = (label: string, mealPeople: string) => `
    do $$ begin
      ${insertPeriod(mealPeople)}
      insert into r values ('${label}:allowed');
    exception when check_violation then
      insert into r values ('${label}:refused');
    end $$;`;

  it("enforces meal_people check constraint and validates tap-water & cooked-food SQL helpers", () => {
    expect(seeded(
      attempt("null", "null"),
      attempt("valid", `'{"breakfast": 2, "dinner": 4}'::jsonb`),
      attempt("slot", `'{"meal-3": 30}'::jsonb`),
      attempt("zero", `'{"dinner": 0}'::jsonb`),
      attempt("over30", `'{"dinner": 31}'::jsonb`),
      attempt("decimal", `'{"dinner": 2.5}'::jsonb`),
      attempt("badkey", `'{"brunch": 2}'::jsonb`),
      attempt("array", `'[2]'::jsonb`),
      record(`public._shopping_is_plain_tap_water('water')`),
      record(`public._shopping_is_plain_tap_water('warm tap water')`),
      record(`public._shopping_is_plain_tap_water('Sparkling water')`),
      record(`public._shopping_is_plain_tap_water('bottled water')`),
      record(`public._shopping_purchase_state('Rice, cooked', 'cooked', 180, 'known')`),
      record(`public._shopping_purchase_name('Rice, cooked', 'cooked', 180, 'known')`),
      record(`public._shopping_purchase_state('Rice, cooked', 'cooked', null, 'unknown')`),
      record(`public._shopping_purchase_name('Rice, cooked', 'cooked', null, 'unknown')`),
      record(`public._shopping_purchase_name('ready-to-eat cooked rice', 'cooked', null, 'unknown')`),
    )).toEqual([
      "null:allowed", "valid:allowed", "slot:allowed",
      "zero:refused", "over30:refused", "decimal:refused", "badkey:refused", "array:refused",
      "true", "true", "false", "false",
      "raw", "Rice",
      "cooked", "Rice (raw weight unknown)",
      "ready-to-eat cooked rice",
    ]);
  });

  it("re-runs idempotently and down refuses while meal_people data exists without allow_down_data_loss", () => {
    expect(seeded(
      UP,
      insertPeriod("null"),
      DOWN,
      record(`(select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'shopping_periods' and column_name = 'meal_people')`),
    )).toEqual(["0"]);

    expect(() => seeded(insertPeriod(`'{"dinner": 4}'::jsonb`), DOWN))
      .toThrow(/lists have per-meal diners; set app\.allow_down_data_loss = on/);
  });
});
