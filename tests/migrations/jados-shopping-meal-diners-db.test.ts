/** Static replay & live Postgres checks: 20270119090000 shopping meal diners and purchase form. */
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { migPair, readDown, readMig } from "./_sql-read";
import { hasAll, seededR } from "./_mig-a-helpers";

const [ORIGINAL, KEEPS, UNKNOWN_STOCK, GLOBAL_CLOCK, PANTRY] = [
  "20261128090000_recipe_plan_accept.sql", "20261209090300_recipe_accept_keeps_selection.sql",
  "20261231100000_recipe_accept_unknown_need_stock.sql", "20270105110100_recipe_catalog_global_clock.sql",
  "20270115090000_jados_pantry_freshness.sql"].map(readMig);
const [UP, DOWN] = migPair("20270119090000_jados_shopping_meal_diners_and_purchase_form.sql");
const DOWN_MODES = readDown("20270124090000_jados_shopping_modes_and_areas.down.sql");
const lits = (sql: string, n: string) => [...sql.slice(sql.indexOf(`${n} text[] := array[`),
  sql.indexOf("];", sql.indexOf(`${n} text[] := array[`))).matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1].replaceAll("''", "'"));
const sqlVar = (sql: string, n: string) => { const m = new RegExp(`${n} text := '((?:[^']|'')*)';`).exec(sql);
  expect(m, `missing SQL variable ${n}`).toBeTruthy(); return m![1].replaceAll("''", "'"); };
const cnt = (t: string, p: string) => t.split(p).length - 1;
const patchArr = (b: string, sql: string) => lits(sql, "anchors").reduce((acc, a, i) => {
  expect(cnt(acc, a)).toBe(1); return acc.replace(a, () => lits(sql, "replacements")[i]); }, b);
const V1_CMT = "-- raw purchase mass is already known, otherwise keep the line with no invented weight.";
const GRP_C = "select identity,min(name collate \"C\") as name,bool_or(required) as required,";
const PN2 = "public._shopping_purchase_name(i.name,i.state)";
const rev = (sig: string, to: string) => `revoke all on function public.${sig} from ${to};`;
const gr = (sig: string, to: string) => `grant execute on function public.${sig} to ${to};`;
const priorBody = () => {
  const open = ORIGINAL.indexOf("$$", ORIGINAL.indexOf("create function public.recipe_accept_preview(")) + 2;
  const base = patchArr(patchArr(ORIGINAL.slice(open, ORIGINAL.indexOf("$$;", open)), KEEPS), UNKNOWN_STOCK);
  const a = /anchor text := \$a\$([\s\S]*?)\$a\$;/.exec(GLOBAL_CLOCK)?.[1];
  const p = /patched text := \$a\$([\s\S]*?)\$a\$;/.exec(GLOBAL_CLOCK)?.[1];
  expect(a && p && cnt(base, a) === 1).toBeTruthy();
  return patchArr(base.replace(a!, p!), PANTRY);
};
const applyUpTo = (body: string) => {
  if (body.includes("JD-012 source-names (JADOS 04a)")) return body;
  if (!body.includes("JD-009 (JADOS 04a)")) return patchArr(body, UP);
  const [f4, v1c, grp, src] = ["draft_four_arg", "draft_v1_comment", "draft_grouped", "draft_sources"].map((n) => sqlVar(UP, n));
  const u = body.includes(f4) ? body.replace(f4, PN2).replace(v1c, V1_CMT) : body; expect([cnt(u, grp), cnt(u, src)]).toEqual([1, 1]);
  return u.replace(grp, GRP_C).replace(src, () => lits(UP, "replacements")[4]);
};
const draftBody = (v: "v1-four-arg" | "v2-pre-source-names") => {
  const b = patchArr(priorBody(), UP).replace(GRP_C, sqlVar(UP, "draft_grouped"))
    .replace(lits(UP, "replacements")[4], () => sqlVar(UP, "draft_sources"));
  return v === "v1-four-arg" ? b.replace(PN2, sqlVar(UP, "draft_four_arg")).replace(V1_CMT, sqlVar(UP, "draft_v1_comment")) : b;
};
describe("20270119090000_jados_shopping_meal_diners_and_purchase_form.sql (static replay)", () => {
  const [anchors, reps] = [lits(UP, "anchors"), lits(UP, "replacements")];
  it("patches exact anchors with grants, C1/C2 rules, C4 draft upgrades, and C3 reversible down", () => {
    const body = priorBody(); expect([anchors.length, reps.length]).toEqual([5, 5]);
    for (const a of anchors) expect(cnt(body, a)).toBe(1);
    expect([body.includes("JD-009 (JADOS 04a)"), body.includes("JD-012 source-names (JADOS 04a)")]).toEqual([false, false]);
    const all = "public, anon, authenticated";
    hasAll(UP, ["if position('JD-012 source-names (JADOS 04a)' in definition) > 0 then", "set local lock_timeout = '3s';",
      rev("shopping_meal_people_valid(jsonb)", "public, anon"), gr("shopping_meal_people_valid(jsonb)", "authenticated, service_role"),
      rev("_shopping_is_plain_tap_water(text)", all), rev("_shopping_purchase_state(text, text, numeric, text)", all),
      rev("_shopping_purchase_name(text, text)", all),
      "drop function if exists public._shopping_purchase_name(text, text, numeric, text);",
      rev("recipe_accept_preview(uuid,uuid,boolean)", "public, anon"), gr("recipe_accept_preview(uuid,uuid,boolean)", "authenticated"),
      "btrim(regexp_replace(lower(coalesce(p_name, '')), '\\s+', ' ', 'g'))", "regexp_replace(part, '^\\s+|\\s+$', '', 'g')",
      "earlier local draft detected in recipe_accept_preview; run " +
        "supabase/migrations/down/20270119090000_jados_shopping_meal_diners_and_purchase_form.down.sql"]);
    const patched = patchArr(body, UP);
    hasAll(patched, ["JD-009 (JADOS 04a)", "v_period.meal_people", "JD-012 (JADOS 04a)", "JD-012 source-names (JADOS 04a)",
      "where not public._shopping_is_plain_tap_water(i.name)",
      "public._shopping_purchase_state(i.name,i.state,i.purchase_grams,i.purchase_conversion_status)",
      PN2, "min(name collate \"C\") as name", "'ingredientName',regexp_replace(i.name,'^\\s+|\\s+$','','g')",
      "JD-005 (JADOS 04)", "W024 (audit A049)", "kept selection changed", "W072"]);
    for (const b of [draftBody("v1-four-arg"), draftBody("v2-pre-source-names"), patched]) expect(applyUpTo(b)).toBe(patched);
    expect([lits(DOWN, "anchors"), lits(DOWN, "replacements")]).toEqual([anchors, reps]);
    const lockIdx = DOWN.indexOf("lock table public.shopping_periods in access exclusive mode;");
    expect(lockIdx > -1 && DOWN.indexOf("do $guard$") > lockIdx).toBe(true);
    expect(DOWN).toContain("execute 'select exists (select 1 from public.shopping_periods where meal_people is not null)'");
    expect(DOWN).not.toMatch(/and exists \(select 1 from public\.shopping_periods where meal_people is not null\)/);
    let revBody = patched;
    reps.forEach((rep, i) => { expect(cnt(revBody, rep)).toBe(1); revBody = revBody.replace(rep, () => anchors[i]); });
    expect(revBody).toBe(body); hasAll(DOWN, ["if position('JD-009 (JADOS 04a)' in definition) = 0 then return; end if;",
      "app.allow_down_data_loss", gr("recipe_accept_preview(uuid,uuid,boolean)", "authenticated")]);
  });
});

const [A, TARGET_ID, R1, REV1, R2, REV2, PREV_ID, REQ_ID] =
  ["9d9", "9da", "9e1", "9e2", "9e3", "9e4", "9f1", "9f2"].map((s) => `a0000000-0000-4000-8000-000000000${s}`);
describe.skipIf(!HAS_DB)("20270119090000_jados_shopping_meal_diners_and_purchase_form.sql (Postgres, rolled back)", () => {
  const colCnt = "(select count(*) from information_schema.columns where table_schema='public' " +
    "and table_name='shopping_periods' and column_name='meal_people')";
  const seeded = (...s: string[]) => seededR(runSql(`select ${colCnt};`) !== "0" ? "" : UP, [[A, "jd009-a@meal-companion.test"]], s);
  const rec = (e: string) => `insert into r select (${e})::text;`;
  const insP = (mp: string) => "insert into public.shopping_periods (user_id,start_date,end_date,timezone,people,meal_people," +
    `mode,effort,variety) values ('${A}','2026-12-14','2026-12-20','UTC',2,${mp},'balanced','standard','balanced');`;
  const att = (k: string, mp: string) => `do $$ begin ${insP(mp)} insert into r values ('${k}:allowed'); ` +
    `exception when check_violation then insert into r values ('${k}:refused'); end $$;`;
  it("validates meal_people, helpers, C1/C2 accept preview, C3 down/up, and C4 draft upgrade", () => {
    const cases: [string, string][] = [["null", "null"], ["valid", `'{"breakfast":2,"dinner":4}'::jsonb`],
      ["slot", `'{"meal-3":30}'::jsonb`], ["zero", `'{"dinner":0}'::jsonb`], ["over30", `'{"dinner":31}'::jsonb`],
      ["decimal", `'{"dinner":2.5}'::jsonb`], ["badkey", `'{"brunch":2}'::jsonb`], ["array", `'[2]'::jsonb`]];
    const [tw, ps, pn] = ["is_plain_tap_water", "purchase_state", "purchase_name"].map((f) => (s: string) => `public._shopping_${f}(${s})`);
    const exprs = [tw("'water'"), tw("'warm tap water'"), tw("chr(9) || 'water' || chr(9)"), tw("'Sparkling water'"),
      tw("'bottled water'"), ps("'Rice, cooked','cooked',180,'known'"), pn("'Rice, cooked','cooked'"),
      pn("'Rice,' || chr(9) || 'cooked','cooked'"), ps("'Rice, cooked','cooked',null,'unknown'"),
      ps("chr(9) || 'ready-to-eat rice','cooked',180,'known'"), pn("'cooked broccoli','cooked'"),
      pn("'ready-to-eat cooked rice','cooked'")];
    expect(seeded(...cases.map(([k, v]) => att(k, v)), ...exprs.map(rec))).toEqual([
      "null:allowed", "valid:allowed", "slot:allowed", "zero:refused", "over30:refused", "decimal:refused", "badkey:refused",
      "array:refused", "true", "true", "true", "false", "false", "raw", "Rice", "Rice", "cooked", "cooked",
      "broccoli", "ready-to-eat cooked rice"]);
    const nutr = `'{"kcal":{"value":200,"status":"estimated"},"protein":{"value":20,"status":"estimated"},` +
      `"carbs":{"value":10,"status":"estimated"},"fat":{"value":8,"status":"estimated"}}'::jsonb`;
    const ch = (slotId: string, recipeId: string, recipeRevisionId: string, batchId: string) => ({
      localDate: "2026-12-14", slotId, recipeId, recipeRevisionId, servingFraction: 1, servingsConsumed: 2, batchId,
      preparedOn: "2026-12-14", expectedPlanRevision: 0, evidenceIssues: [],
      slotBaseline: { dayRevision: 0, swap: null, override: null, eaten: null } });
    const ln = (id: string, name: string, foodDbId: string) => ({ id, origin: "plan", name, needGrams: null,
      identity: { foodRefId: null, foodDbId, catalogFoodRevisionId: null, purchaseState: "cooked", variantKey: "cooked" } });
    const ids = ["preview:eggs", "preview:beef", "preview:rice"];
    const proof = JSON.stringify({
      authorityDate: "2026-12-14", authority: { targetRevisionId: TARGET_ID, targetRevision: 1 }, periodId: null, periodRevision: null,
      period: { startDate: "2026-12-14", endDate: "2026-12-14", timezone: "UTC", people: 2, mealCoverage: ["breakfast", "dinner"],
        mode: "balanced", effort: "standard", maxActiveMinutes: null, variety: "balanced", budgetAmount: null,
        currency: null, locale: null, lockMode: "none" },
      basket: [], blockingIssues: [], choices: [ch("meal-1", R1, REV1, "b-1"), ch("meal-2", R2, REV2, "b-2")],
      lines: [ln(ids[0], "eggs", "egg-hard-boiled"), ln(ids[1], "lean ground beef", "ground-beef-90-10-cooked"),
        ln(ids[2], "ready-to-eat cooked rice", "white-rice-cooked")],
      replenishment: [{ window: { startDate: "2026-12-14", endDate: "2026-12-14" },
        lines: ids.map((lineId) => ({ lineId, needGrams: null, confirmedStockGrams: null, buyGrams: null })) }],
    });
    const c = "cooked"; const rv = [REV1, REV2];
    const items = [[rv[0], 1, "hard-boiled eggs", "egg-hard-boiled", 200, c, "null", "unknown"],
      [rv[0], 2, "cooked lean ground beef", "ground-beef-90-10-cooked", 300, c, "null", "unknown"],
      [rv[0], 3, "cooked rice", "white-rice-cooked", 300, c, "null", "unknown"],
      [rv[0], 4, "water", "water", 200, "as_purchased", "200", "known"],
      [rv[1], 1, "ready-to-eat cooked rice", "white-rice-cooked", 300, c, "null", "unknown"]]
      .map(([r, sq, nm, db, g, st, pg, cv]) => `('${r}',${sq},'${nm}','${db}',${g},'g',${g},'${st}',true,${pg},'${cv}',${nutr})`).join(",");
    const P = "public.recipe_";
    expect(seeded(`insert into public.target_profiles (id,user_id,effective_from,rev,kcal_train,kcal_rest,authored_by,mode,protein_g,` +
      `fat_g,carb_g,protein_g_min) values ('${TARGET_ID}','${A}','2026-12-01',1,2200,2000,'user','grams',150,70,220,120); ` +
      `insert into ${P}catalog (id,slug,author,rights_kind,rights_record,source_revision) values ` +
      `('${R1}','c1-pilot-eggs-beef-rice','Test','original','Original test recipe for C1','v1'),` +
      `('${R2}','c1-pilot-rte-rice','Test','original','Original test recipe for C1 grouped','v1'); ` +
      `insert into ${P}catalog_revisions (id,recipe_id,rev,name,effort,servings,yield_status) values ` +
      `('${REV1}','${R1}',1,'Pilot egg beef rice bowl','minimal',2,'unknown'),` +
      `('${REV2}','${R2}',1,'Pilot ready-to-eat rice bowl','none',2,'unknown'); ` +
      `insert into ${P}catalog_items (recipe_revision_id,seq,name,food_db_id,quantity,unit,grams,state,required,purchase_grams,` +
      `purchase_conversion_status,nutrition) values ${items}; insert into ${P}catalog_steps (recipe_revision_id,seq,instruction) ` +
      `values ('${REV1}',1,'Combine everything in a bowl.'),('${REV2}',1,'Warm the rice and serve.'); update ${P}catalog set ` +
      `publication_state='published',current_revision_id=case id when '${R1}' then '${REV1}'::uuid else '${REV2}'::uuid end ` +
      `where id in ('${R1}','${R2}'); insert into ${P}plan_state (user_id) values ('${A}') on conflict do nothing; ` +
      `insert into ${P}plan_previews (id,user_id,kind,proof,state_rev,expires_at) select '${PREV_ID}','${A}','shopping',` +
      `'${proof}'::jsonb,s.rev+c.rev,now()+interval '15 minutes' from ${P}plan_state s,${P}catalog_clock c ` +
      `where s.user_id='${A}' and c.id=1; set local role authenticated; set local request.jwt.claim.sub='${A}'; ` +
      `set local request.jwt.claims='{"sub":"${A}","role":"authenticated"}'; select ${P}accept_preview('${PREV_ID}'::uuid,` +
      `'${REQ_ID}'::uuid,true); reset role; insert into r select name || '|' || coalesce((select string_agg(coalesce(` +
      `s->>'ingredientName','<same>'),',' order by ord) from jsonb_array_elements(sources) with ordinality as e(s,ord)),'') ` +
      `from public.shopping_lines where user_id='${A}' order by name collate "C";`))
      .toEqual(["eggs|hard-boiled eggs", "lean ground beef|cooked lean ground beef", "ready-to-eat cooked rice|cooked rice,<same>"]);
    expect(seeded(UP, insP("null"), DOWN_MODES, DOWN, DOWN, rec(colCnt))).toEqual(["0"]);
    expect(() => seeded(insP(`'{"dinner":4}'::jsonb`), DOWN_MODES, DOWN))
      .toThrow(/lists have per-meal diners; set app\.allow_down_data_loss = on/);
    const def = `pg_get_functiondef('${P}accept_preview(uuid,uuid,boolean)'::regprocedure)`;
    expect(seeded("create or replace function public._shopping_purchase_name(p_name text,p_state text,p_purchase_grams numeric," +
      "p_conversion text) returns text language sql immutable parallel safe set search_path='' as $fn$ " +
      "select btrim(coalesce(p_name,'')) $fn$;",
    `do $sim$ declare d text; fs text := $fs$${lits(UP, "replacements")[4]}$fs$; os text := $os$${sqlVar(UP, "draft_sources")}$os$; ` +
      `begin select ${def} into d; d := replace(replace(replace(d,'${PN2}','${sqlVar(UP, "draft_four_arg")}'),` +
      `'${V1_CMT}','${sqlVar(UP, "draft_v1_comment")}'),'${GRP_C}','${sqlVar(UP, "draft_grouped")}'); ` +
      "execute replace(d,fs,os); end $sim$;",
    UP, rec(`position('JD-012 source-names (JADOS 04a)' in ${def}) > 0`),
    rec(`position('${sqlVar(UP, "draft_four_arg")}' in ${def}) = 0`),
    rec("(select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' " +
      "and p.proname='_shopping_purchase_name' and p.pronargs=4)"))).toEqual(["true", "true", "0"]);
  });
});
