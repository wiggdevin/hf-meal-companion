// Static replay and optional live-Postgres checks on
// `20270119090000_jados_shopping_meal_diners_and_purchase_form.sql` and its down file.
// Replays every migration that defines or patches `public.recipe_accept_preview(uuid,uuid,boolean)`
// in timestamp order, verifies anchors, security/grants, C1-C4 invariants and down byte-for-byte
// restoration, and runs live SQL checks against Postgres when SUPABASE_TEST_DB_URL is available.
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
const DOWN_MODES = read("supabase/migrations/down/20270124090000_jados_shopping_modes_and_areas.down.sql");

function literals(sql: string, name: string): string[] {
  const start = sql.indexOf(`${name} text[] := array[`);
  const end = sql.indexOf("];", start);
  return [...sql.slice(start, end).matchAll(/'((?:[^']|'')*)'/g)]
    .map((match) => match[1].replaceAll("''", "'"));
}

function sqlVar(sql: string, name: string): string {
  const match = new RegExp(`${name} text := '((?:[^']|'')*)';`).exec(sql);
  expect(match, `missing SQL variable ${name}`).toBeTruthy();
  return match![1].replaceAll("''", "'");
}

const occurrences = (text: string, part: string) => text.split(part).length - 1;

function patchArray(body: string, sql: string): string {
  const anchors = literals(sql, "anchors");
  const replacements = literals(sql, "replacements");
  anchors.forEach((anchor, index) => {
    expect(occurrences(body, anchor)).toBe(1);
    body = body.replace(anchor, () => replacements[index]);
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

/** Simulates the UP `$migration$` block against an arbitrary existing `recipe_accept_preview` body. */
function applyUpTo(body: string): string {
  if (body.includes("JD-012 source-names (JADOS 04a)")) return body;
  const replacements = literals(UP, "replacements");
  if (body.includes("JD-009 (JADOS 04a)")) {
    const draftFourArg = sqlVar(UP, "draft_four_arg");
    const draftV1Comment = sqlVar(UP, "draft_v1_comment");
    const draftGrouped = sqlVar(UP, "draft_grouped");
    const draftSources = sqlVar(UP, "draft_sources");
    let upgraded = body;
    if (upgraded.includes(draftFourArg)) {
      upgraded = upgraded.replace(draftFourArg, "public._shopping_purchase_name(i.name,i.state)");
      upgraded = upgraded.replace(
        draftV1Comment,
        "-- raw purchase mass is already known, otherwise keep the line with no invented weight.",
      );
    }
    expect(occurrences(upgraded, draftGrouped)).toBe(1);
    expect(occurrences(upgraded, draftSources)).toBe(1);
    upgraded = upgraded.replace(
      draftGrouped,
      "select identity,min(name collate \"C\") as name,bool_or(required) as required,",
    );
    upgraded = upgraded.replace(draftSources, () => replacements[4]);
    return upgraded;
  }
  return patchArray(body, UP);
}

/** Reconstructs the earlier local draft bodies (v1: 4-arg helper, v2: 2-arg pre-source-names). */
function draftBody(version: "v1-four-arg" | "v2-pre-source-names"): string {
  const final = patchArray(priorBody(), UP);
  const draftGrouped = sqlVar(UP, "draft_grouped");
  const draftSources = sqlVar(UP, "draft_sources");
  let body = final
    .replace("select identity,min(name collate \"C\") as name,bool_or(required) as required,", draftGrouped)
    .replace(literals(UP, "replacements")[4], () => draftSources);
  if (version === "v1-four-arg") {
    body = body
      .replace("public._shopping_purchase_name(i.name,i.state)", sqlVar(UP, "draft_four_arg"))
      .replace(
        "-- raw purchase mass is already known, otherwise keep the line with no invented weight.",
        sqlVar(UP, "draft_v1_comment"),
      );
  }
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
    expect(body).not.toContain("JD-012 source-names (JADOS 04a)");
    expect(UP).toContain("if position('JD-012 source-names (JADOS 04a)' in definition) > 0 then");
    expect(UP).toContain("set local lock_timeout = '3s';");
    expect(UP).toContain("revoke all on function public.shopping_meal_people_valid(jsonb) from public, anon;");
    expect(UP).toContain("grant execute on function public.shopping_meal_people_valid(jsonb) to authenticated, service_role;");
    expect(UP).toContain("revoke all on function public._shopping_is_plain_tap_water(text) from public, anon, authenticated;");
    expect(UP).toContain("revoke all on function public._shopping_purchase_state(text, text, numeric, text) from public, anon, authenticated;");
    expect(UP).toContain("revoke all on function public._shopping_purchase_name(text, text) from public, anon, authenticated;");
    expect(UP).toContain("drop function if exists public._shopping_purchase_name(text, text, numeric, text);");
    expect(UP).toContain("revoke all on function public.recipe_accept_preview(uuid,uuid,boolean) from public, anon;");
    expect(UP).toContain("grant execute on function public.recipe_accept_preview(uuid,uuid,boolean) to authenticated;");
  });

  it("C1 & C2: carries differing source ingredient names, uses deterministic collate C grouped names, and strips all whitespace", () => {
    const body = patchArray(priorBody(), UP);
    expect(body).toContain("JD-009 (JADOS 04a)");
    expect(body).toContain("v_period.meal_people");
    expect(body).toContain("JD-012 (JADOS 04a)");
    expect(body).toContain("JD-012 source-names (JADOS 04a)");
    expect(body).toContain("where not public._shopping_is_plain_tap_water(i.name)");
    expect(body).toContain("public._shopping_purchase_state(i.name,i.state,i.purchase_grams,i.purchase_conversion_status)");
    expect(body).toContain("public._shopping_purchase_name(i.name,i.state)");
    // C2: deterministic C-collation minimum matching JS `<` and full `\s` trimming (tabs included).
    expect(body).toContain('min(name collate "C") as name');
    expect(UP).toContain("btrim(regexp_replace(lower(coalesce(p_name, '')), '\\s+', ' ', 'g'))");
    expect(UP).toContain("regexp_replace(part, '^\\s+|\\s+$', '', 'g')");
    // C1: sources jsonb carries differing recipe ingredient names.
    expect(body).toContain("'ingredientName',regexp_replace(i.name,'^\\s+|\\s+$','','g')");
    // Prior migration markers stay intact.
    expect(body).toContain("JD-005 (JADOS 04)");
    expect(body).toContain("W024 (audit A049)");
    expect(body).toContain("kept selection changed");
    expect(body).toContain("W072");
  });

  it("C4: detects and upgrades earlier local drafts (4-arg helper and pre-source-names) to the exact final body", () => {
    const expectedFinal = patchArray(priorBody(), UP);
    expect(applyUpTo(draftBody("v1-four-arg"))).toBe(expectedFinal);
    expect(applyUpTo(draftBody("v2-pre-source-names"))).toBe(expectedFinal);
    // Re-running on final is a no-op.
    expect(applyUpTo(expectedFinal)).toBe(expectedFinal);
    // Unrecognized earlier draft refuses with clear recovery instruction.
    expect(UP).toContain("earlier local draft detected in recipe_accept_preview; run supabase/migrations/down/20270119090000_jados_shopping_meal_diners_and_purchase_form.down.sql");
  });

  it("C3: down locks shopping_periods BEFORE the data-loss check, queries meal_people dynamically in an existence branch, and restores prior body byte for byte", () => {
    expect(literals(DOWN, "anchors")).toEqual(anchors);
    expect(literals(DOWN, "replacements")).toEqual(replacements);
    const lockIndex = DOWN.indexOf("lock table public.shopping_periods in access exclusive mode;");
    const guardIndex = DOWN.indexOf("do $guard$");
    expect(lockIndex).toBeGreaterThan(-1);
    expect(guardIndex).toBeGreaterThan(lockIndex);
    // Dynamic execute inside the column-existence branch prevents failure on a second down run.
    expect(DOWN).toContain("execute 'select exists (select 1 from public.shopping_periods where meal_people is not null)'");
    expect(DOWN).not.toMatch(/and exists \(select 1 from public\.shopping_periods where meal_people is not null\)/);
    let body = patchArray(priorBody(), UP);
    replacements.forEach((replacement, index) => {
      expect(occurrences(body, replacement)).toBe(1);
      body = body.replace(replacement, () => anchors[index]);
    });
    expect(body).toBe(priorBody());
    expect(DOWN).toContain("if position('JD-009 (JADOS 04a)' in definition) = 0 then return; end if;");
    expect(DOWN).toContain("app.allow_down_data_loss");
    expect(DOWN).toContain("grant execute on function public.recipe_accept_preview(uuid,uuid,boolean) to authenticated;");
  });
});

const A = "a0000000-0000-4000-8000-0000000009d9";
const TARGET_ID = "a0000000-0000-4000-8000-0000000009da";
const RECIPE_1 = "a0000000-0000-4000-8000-0000000009e1";
const REV_1 = "a0000000-0000-4000-8000-0000000009e2";
const RECIPE_2 = "a0000000-0000-4000-8000-0000000009e3";
const REV_2 = "a0000000-0000-4000-8000-0000000009e4";
const PREVIEW_ID = "a0000000-0000-4000-8000-0000000009f1";
const REQ_ID = "a0000000-0000-4000-8000-0000000009f2";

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

  it("enforces meal_people check constraint and validates tap-water, cooked-food & C2 whitespace SQL helpers", () => {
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
      record(`public._shopping_is_plain_tap_water(chr(9) || 'water' || chr(9))`),
      record(`public._shopping_is_plain_tap_water('Sparkling water')`),
      record(`public._shopping_is_plain_tap_water('bottled water')`),
      record(`public._shopping_purchase_state('Rice, cooked', 'cooked', 180, 'known')`),
      record(`public._shopping_purchase_name('Rice, cooked', 'cooked')`),
      record(`public._shopping_purchase_name('Rice,' || chr(9) || 'cooked', 'cooked')`),
      record(`public._shopping_purchase_state('Rice, cooked', 'cooked', null, 'unknown')`),
      record(`public._shopping_purchase_state(chr(9) || 'ready-to-eat rice', 'cooked', 180, 'known')`),
      record(`public._shopping_purchase_name('cooked broccoli', 'cooked')`),
      record(`public._shopping_purchase_name('ready-to-eat cooked rice', 'cooked')`),
    )).toEqual([
      "null:allowed", "valid:allowed", "slot:allowed",
      "zero:refused", "over30:refused", "decimal:refused", "badkey:refused", "array:refused",
      "true", "true", "true", "false", "false",
      "raw", "Rice", "Rice",
      "cooked", "cooked", "broccoli",
      "ready-to-eat cooked rice",
    ]);
  });

  it("C1 & C2: recipe_accept_preview stores purchase names and carries differing source ingredient names in shopping_lines.sources", () => {
    const nutrition = `'{"kcal":{"value":200,"status":"estimated"},"protein":{"value":20,"status":"estimated"},"carbs":{"value":10,"status":"estimated"},"fat":{"value":8,"status":"estimated"}}'::jsonb`;
    const rows = seeded(`
      insert into public.target_profiles (id, user_id, effective_from, rev, kcal_train, kcal_rest,
        authored_by, mode, protein_g, fat_g, carb_g, protein_g_min)
      values ('${TARGET_ID}', '${A}', '2026-12-01', 1, 2200, 2000, 'user', 'grams', 150, 70, 220, 120);

      insert into public.recipe_catalog (id, slug, author, rights_kind, rights_record, source_revision)
      values
        ('${RECIPE_1}', 'c1-pilot-eggs-beef-rice', 'Test', 'original', 'Original test recipe for C1', 'v1'),
        ('${RECIPE_2}', 'c1-pilot-rte-rice', 'Test', 'original', 'Original test recipe for C1 grouped', 'v1');

      insert into public.recipe_catalog_revisions (id, recipe_id, rev, name, effort, servings, yield_status)
      values
        ('${REV_1}', '${RECIPE_1}', 1, 'Pilot egg beef rice bowl', 'minimal', 2, 'unknown'),
        ('${REV_2}', '${RECIPE_2}', 1, 'Pilot ready-to-eat rice bowl', 'none', 2, 'unknown');

      insert into public.recipe_catalog_items (recipe_revision_id, seq, name, food_db_id, quantity, unit, grams, state, required, purchase_grams, purchase_conversion_status, nutrition)
      values
        ('${REV_1}', 1, 'hard-boiled eggs', 'egg-hard-boiled', 200, 'g', 200, 'cooked', true, null, 'unknown', ${nutrition}),
        ('${REV_1}', 2, 'cooked lean ground beef', 'ground-beef-90-10-cooked', 300, 'g', 300, 'cooked', true, null, 'unknown', ${nutrition}),
        ('${REV_1}', 3, 'cooked rice', 'white-rice-cooked', 300, 'g', 300, 'cooked', true, null, 'unknown', ${nutrition}),
        ('${REV_1}', 4, 'water', 'water', 200, 'g', 200, 'as_purchased', true, 200, 'known', ${nutrition}),
        ('${REV_2}', 1, 'ready-to-eat cooked rice', 'white-rice-cooked', 300, 'g', 300, 'cooked', true, null, 'unknown', ${nutrition});

      insert into public.recipe_catalog_steps (recipe_revision_id, seq, instruction)
      values ('${REV_1}', 1, 'Combine everything in a bowl.'), ('${REV_2}', 1, 'Warm the rice and serve.');
      update public.recipe_catalog set publication_state = 'published',
        current_revision_id = case id when '${RECIPE_1}' then '${REV_1}'::uuid else '${REV_2}'::uuid end
      where id in ('${RECIPE_1}', '${RECIPE_2}');

      insert into public.recipe_plan_state (user_id) values ('${A}') on conflict do nothing;

      do $$
      declare
        v_state_rev bigint;
        v_proof jsonb;
      begin
        select s.rev + c.rev into v_state_rev
          from public.recipe_plan_state s, public.recipe_catalog_clock c
          where s.user_id = '${A}' and c.id = 1;

        v_proof := jsonb_build_object(
          'authorityDate', '2026-12-14',
          'authority', jsonb_build_object('targetRevisionId', '${TARGET_ID}', 'targetRevision', 1),
          'periodId', null,
          'periodRevision', null,
          'period', jsonb_build_object(
            'startDate', '2026-12-14', 'endDate', '2026-12-14', 'timezone', 'UTC',
            'people', 2, 'mealCoverage', jsonb_build_array('breakfast', 'dinner'),
            'mode', 'balanced', 'effort', 'standard', 'maxActiveMinutes', null,
            'variety', 'balanced', 'budgetAmount', null, 'currency', null, 'locale', null, 'lockMode', 'none'
          ),
          'basket', '[]'::jsonb,
          'blockingIssues', '[]'::jsonb,
          'choices', jsonb_build_array(
            jsonb_build_object(
              'localDate', '2026-12-14', 'slotId', 'meal-1',
              'recipeId', '${RECIPE_1}', 'recipeRevisionId', '${REV_1}',
              'servingFraction', 1, 'servingsConsumed', 2,
              'batchId', 'b-1', 'preparedOn', '2026-12-14',
              'expectedPlanRevision', 0, 'evidenceIssues', '[]'::jsonb,
              'slotBaseline', jsonb_build_object('dayRevision', 0, 'swap', null, 'override', null, 'eaten', null)
            ),
            jsonb_build_object(
              'localDate', '2026-12-14', 'slotId', 'meal-2',
              'recipeId', '${RECIPE_2}', 'recipeRevisionId', '${REV_2}',
              'servingFraction', 1, 'servingsConsumed', 2,
              'batchId', 'b-2', 'preparedOn', '2026-12-14',
              'expectedPlanRevision', 0, 'evidenceIssues', '[]'::jsonb,
              'slotBaseline', jsonb_build_object('dayRevision', 0, 'swap', null, 'override', null, 'eaten', null)
            )
          ),
          'lines', jsonb_build_array(
            jsonb_build_object(
              'id', 'preview:eggs', 'origin', 'plan', 'name', 'eggs',
              'identity', jsonb_build_object('foodRefId', null, 'foodDbId', 'egg-hard-boiled', 'catalogFoodRevisionId', null, 'purchaseState', 'cooked', 'variantKey', 'cooked'),
              'needGrams', null
            ),
            jsonb_build_object(
              'id', 'preview:beef', 'origin', 'plan', 'name', 'lean ground beef',
              'identity', jsonb_build_object('foodRefId', null, 'foodDbId', 'ground-beef-90-10-cooked', 'catalogFoodRevisionId', null, 'purchaseState', 'cooked', 'variantKey', 'cooked'),
              'needGrams', null
            ),
            jsonb_build_object(
              'id', 'preview:rice', 'origin', 'plan', 'name', 'ready-to-eat cooked rice',
              'identity', jsonb_build_object('foodRefId', null, 'foodDbId', 'white-rice-cooked', 'catalogFoodRevisionId', null, 'purchaseState', 'cooked', 'variantKey', 'cooked'),
              'needGrams', null
            )
          ),
          'replenishment', jsonb_build_array(
            jsonb_build_object(
              'window', jsonb_build_object('startDate', '2026-12-14', 'endDate', '2026-12-14'),
              'lines', jsonb_build_array(
                jsonb_build_object('lineId', 'preview:eggs', 'needGrams', null, 'confirmedStockGrams', null, 'buyGrams', null),
                jsonb_build_object('lineId', 'preview:beef', 'needGrams', null, 'confirmedStockGrams', null, 'buyGrams', null),
                jsonb_build_object('lineId', 'preview:rice', 'needGrams', null, 'confirmedStockGrams', null, 'buyGrams', null)
              )
            )
          )
        );

        insert into public.recipe_plan_previews (id, user_id, kind, proof, state_rev, expires_at)
        values ('${PREVIEW_ID}', '${A}', 'shopping', v_proof, v_state_rev, now() + interval '15 minutes');
      end $$;

      set local role authenticated;
      set local request.jwt.claim.sub = '${A}';
      set local request.jwt.claims = '{"sub": "${A}", "role": "authenticated"}';
      select public.recipe_accept_preview('${PREVIEW_ID}'::uuid, '${REQ_ID}'::uuid, true);
      reset role;

      insert into r
      select name || '|' || coalesce(
        (select string_agg(coalesce(s->>'ingredientName', '<same>'), ',' order by ord)
         from jsonb_array_elements(sources) with ordinality as e(s, ord)),
        ''
      )
      from public.shopping_lines
      where user_id = '${A}'
      order by name collate "C";
    `);

    expect(rows).toEqual([
      "eggs|hard-boiled eggs",
      "lean ground beef|cooked lean ground beef",
      "ready-to-eat cooked rice|cooked rice,<same>",
    ]);
  });

  it("C3: re-runs up idempotently, down refuses with meal_people data, and a second down run succeeds cleanly", () => {
    expect(seeded(
      UP,
      insertPeriod("null"),
      DOWN_MODES,
      DOWN,
      DOWN,
      record(`(select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'shopping_periods' and column_name = 'meal_people')`),
    )).toEqual(["0"]);

    expect(() => seeded(insertPeriod(`'{"dinner": 4}'::jsonb`), DOWN_MODES, DOWN))
      .toThrow(/lists have per-meal diners; set app\.allow_down_data_loss = on/);
  });

  it("C4: up detects and upgrades an earlier 4-arg draft and removes the obsolete 4-arg overload", () => {
    const liveC4 = seeded(
      `create or replace function public._shopping_purchase_name(
        p_name text, p_state text, p_purchase_grams numeric, p_conversion text
      ) returns text language sql immutable parallel safe set search_path = '' as $fn$
        select btrim(coalesce(p_name, ''))
      $fn$;`,
      `do $sim$
      declare
        def text;
        final_sources text := $fs$${literals(UP, "replacements")[4]}$fs$;
        old_sources text := $os$${sqlVar(UP, "draft_sources")}$os$;
      begin
        select pg_get_functiondef('public.recipe_accept_preview(uuid,uuid,boolean)'::regprocedure) into def;
        def := replace(def, 'public._shopping_purchase_name(i.name,i.state)',
          'public._shopping_purchase_name(i.name,i.state,i.purchase_grams,i.purchase_conversion_status)');
        def := replace(def, '-- raw purchase mass is already known, otherwise keep the line with no invented weight.',
          '-- raw purchase mass is already known, otherwise label honestly without inventing weights.');
        def := replace(def, 'select identity,min(name collate "C") as name,bool_or(required) as required,',
          'select identity,min(name) as name,bool_or(required) as required,');
        def := replace(def, final_sources, old_sources);
        execute def;
      end $sim$;`,
      UP,
      record(`position('JD-012 source-names (JADOS 04a)' in pg_get_functiondef('public.recipe_accept_preview(uuid,uuid,boolean)'::regprocedure)) > 0`),
      record(`position('public._shopping_purchase_name(i.name,i.state,i.purchase_grams,i.purchase_conversion_status)' in pg_get_functiondef('public.recipe_accept_preview(uuid,uuid,boolean)'::regprocedure)) = 0`),
      record(`(select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = '_shopping_purchase_name' and p.pronargs = 4)`),
    );
    expect(liveC4).toEqual(["true", "true", "0"]);
  });
});
