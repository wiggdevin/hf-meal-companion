// W034 (20261231200000) & W072 (20270105110100): single clock lock order for audited deadlock pairs.
import "../tenancy/local-only";
import { afterAll, describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { account, background, dropAccounts, evidence, rules, userFood } from "../helpers/world-db";
import { cnt, firstRow, ins } from "./_mig-b-helpers";

const [HOLD_S, drops]: [number, (() => void)[]] = [1.5, []];
const [RPS, CAT, FAE] = ["public.recipe_plan_state", "public.catalog_food_revisions", "public.food_allergen_evidence"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const EV = "select 1 from public.evidence_clock where id = 1 for share";
const rps = (u: string) => `select 1 from ${RPS} where user_id = '${u}' for update`;
const mint = (u: string, f: string) => `select public.get_or_create_food_ref('${u}', 'catalog', ${f}, null)`;
const setMeals = (u: string) => `update public.user_settings set meals_per_day = 4 where user_id = '${u}'`;
const prosrc = (sig: string) => runSql(`select prosrc from pg_proc where oid = 'public.${sig}'::regprocedure`);
const bar = (u: string, g: string) => `select public.catalog_write_provider_revision('${u}', 'off', '${g}', ` +
  `'{"description": "W034 bar ${g}", "per100g": {"protein": 1}}'::jsonb)`;
const evIns = (key: string, u?: string) => ins(FAE, `food_key, allergen, level, source${u ? ", user_id" : ""}`,
  `'${key}', 'peanut', 'no_evidence', 'ingredients'${u ? `, '${u}'` : ""}`);
const dropCat = (sub: string) => `delete from public.food_refs where catalog_food_id in ${sub}; delete from ${CAT} ` +
  `where catalog_food_id in ${sub}; delete from public.catalog_foods where id in ${sub};`;
async function race(lock: string, first: string, second: string, check?: [string, string]) {
  const gate = background(`begin; ${lock}; select pg_sleep(${HOLD_S}); commit;`); await sleep(200);
  const one = background(first); await sleep(300); const two = background(second);
  expect((await Promise.all([gate, one, two]))
    .map(({ code, err }) => (code === 0 && !/deadlock/i.test(err) ? "ok" : err.trim() || `exit ${code}`))).toEqual(["ok", "ok", "ok"]);
  if (check) expect(runSql(check[0])).toBe(check[1]);
}
function catalogFood(desc: string): string {
  const t = crypto.randomUUID();
  const id = firstRow(`with v as (insert into public.catalog_versions (source, version_label) values ('fdc_sr_legacy', ` +
    `'w034-${t}') returning id), f as (insert into public.catalog_foods (source, source_id) values ('fdc_sr_legacy', ` +
    `'w034-${t}') returning id) insert into ${CAT} (description, catalog_food_id, catalog_version_id, quality_class, ` +
    `content_hash, is_active) select '${desc}', f.id, v.id, 'survey', 'w034-${t}', true from f, v returning catalog_food_id`);
  drops.push(() => runSql(`${dropCat(`(${id})`)} delete from public.catalog_versions where version_label = 'w034-${t}';`)); return id;
}
function newGtin(): string {
  const g = `9${String(Date.now()).slice(-8)}${String(Math.floor(Math.random() * 1e5)).padStart(5, "0")}`;
  drops.push(() => runSql(`delete from public.catalog_barcodes where gtin14 = '${g}'; ` +
    dropCat(`(select id from public.catalog_foods where source = 'off' and source_id = '${g}')`))); return g;
}
function favorOf(u: string): string {
  const [set] = JSON.parse(runSql(`select public.favor_family_sets('${u}', array['kiwi']::text[])`)) as { ref_ids: string[] }[];
  return `select public.favor_food_families('${u}', 'kiwi', '${JSON.stringify([set])}'::jsonb, ` +
    `array[${set.ref_ids.map((id) => `'${id}'`).join(",")}]::uuid[], ${rules(u)}, ${evidence()})`;
}
function favorAccount(): string {
  const u = account(); userFood(u, "Kiwi, gold"); userFood(u, "Kiwi, green");
  runSql(`select public.set_food_membership('${u}', 'w034 plum', 'avoid', null, 1)`); return u;
}
describe.skipIf(!HAS_DB)("one clock lock order (W034): the audited deadlock pairs commit", { timeout: 30_000 }, () => {
  afterAll(() => { dropAccounts(); for (const drop of drops.splice(0)) drop(); });
  it.each([
    ["A096: Favor and the same account's first ref for a catalog food", () => {
      const [a, plum] = [favorAccount(), catalogFood("W034 Plum")];
      return race(EV, mint(a, plum), favorOf(a), [`select p.status from public.user_food_prefs p join public.food_refs r ` +
        `on r.id = p.food_ref_id where p.user_id = '${a}' and r.catalog_food_id = ${plum}`, "avoid"]);
    }],
    ["A162: one account's first catalog ref and another account's barcode import", () => {
      const [x, y, plum, g] = [account(), account(), catalogFood("W034 Plum"), newGtin()];
      return race(EV, bar(x, g), mint(y, plum), [`select ${cnt("public.food_refs", `catalog_food_id = ${plum}`)}`, "1"]);
    }],
    ["A162: one account's first catalog ref and another account's Favor", () => {
      const [x, y, plum] = [favorAccount(), account(), catalogFood("W034 Plum")];
      return race(EV, mint(y, plum), favorOf(x), [`select string_agg(status, ',') from public.user_food_prefs ` +
        `where user_id = '${x}' and food_ref_id in (select id from public.food_refs where user_food_id is not null)`, "eats,eats"]);
    }],
    ["A163: Favor and a settings write on the same account", () => {
      const a = favorAccount(); return race(rps(a), setMeals(a), favorOf(a),
        [`select meals_per_day from public.user_settings where user_id = '${a}'`, "4"]);
    }],
    ["A163: set_food_membership and a settings write on the same account", () => {
      const a = favorAccount(); return race(rps(a), setMeals(a), `select public.set_food_membership('${a}', 'kiwi', 'avoid', null, 1)`,
        [`select status from public.food_membership_revisions where user_id = '${a}' and name_norm = 'kiwi'`, "avoid"]);
    }],
    ["an account's allergen evidence write and its Favor", () => {
      const a = favorAccount(); return race(EV, evIns(`user_food:${userFood(a, "W034 granola").foodId}:1`, a), favorOf(a));
    }],
    ["a recipe's first save and the same account's Favor", () => {
      const [a, id] = [favorAccount(), crypto.randomUUID()];
      const op = JSON.stringify({ op_id: crypto.randomUUID(), entity: "recipes", entity_id: id, kind: "create",
        base_rev: null, payload: { name: "W034 stew", servings: 1, items: [] }, client_ts: new Date().toISOString() });
      return race(EV, `select public.apply_sync_op('${a}', '${op}'::jsonb)`, favorOf(a),
        [`select ${cnt("public.food_refs", `user_food_id = '${id}'`)}`, "1"]);
    }],
    ["recipe_plan_bump_state takes the rules row first on every table that also has a rules clock", () => {
      const ht = (fn: string) => `exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgfoid = '${fn}'::regprocedure)`;
      const both = runSql(`select string_agg(c.relname, ',' order by c.relname) from pg_class c where c.relnamespace = ` +
        `'public'::regnamespace and ${ht("public.recipe_plan_bump_state()")} and ${ht("public.rules_clock_bump()")}`).split(",");
      expect([.../tg_table_name in \(([^)]*)\)/.exec(prosrc("recipe_plan_bump_state()"))![1].matchAll(/'(\w+)'/g)]
        .map((m) => m[1]).sort()).toEqual(both);
    }],
    ["W072: an account's evidence then shared evidence, and the same account's recipe preview", async () => {
      const [a, shared] = [account(), catalogFood("W072 Plum")];
      const fk = `user_food:${userFood(a, "W072 granola").foodId}:1`;
      const rev = runSql(`select id from ${CAT} where catalog_food_id = ${shared}`);
      drops.unshift(() => runSql(`delete from ${FAE} where food_key in ('${fk}', 'catalog_revision:${rev}')`));
      runSql(`insert into ${RPS} (user_id, rev) values ('${a}', 1) on conflict (user_id) do nothing`);
      const sum = Number(runSql(`select (select rev from ${RPS} where user_id = '${a}') + ` +
        "(select rev from public.recipe_catalog_clock where id = 1)"));
      const writer = background(`begin; ${evIns(fk, a)} select pg_sleep(${HOLD_S}); ${evIns(`catalog_revision:${rev}`)} commit;`);
      await sleep(300);
      const preview = background(`begin; set local request.jwt.claim.role = 'service_role'; ` +
        `set local request.jwt.claims = '{"role": "service_role"}'; select public.recipe_store_preview('${a}', 'recipe', ` +
        `'{"choices": [], "blockingIssues": []}'::jsonb, ${sum}, now() + interval '10 minutes'); commit;`);
      const [w, p] = await Promise.all([writer, preview]);
      expect([w.code, w.err, p.err]).toEqual([0, expect.not.stringMatching(/deadlock/i), expect.not.stringMatching(/deadlock/i)]);
      expect(p.err).toMatch(/stale preview/);
    }],
    ["W072: the catalog triggers bump one clock row; the previews read it and never lock it", () => {
      for (const fn of ["recipe_plan_bump_global_state", "recipe_plan_bump_food_ref_state", "recipe_plan_bump_allergen_evidence"]) {
        const src = prosrc(`${fn}()`);
        expect([src.includes("_recipe_catalog_bump()"),
          /update public\.recipe_plan_state set rev = rev \+ 1 where user_id is not null/.test(src),
          src.indexOf("_clock_lock_evidence()") < src.indexOf("_recipe_catalog_bump()")], fn).toEqual([true, false, true]);
      }
      for (const fn of ["recipe_store_preview(uuid,text,jsonb,bigint,timestamptz)", "recipe_accept_preview(uuid,uuid,boolean)"]) {
        const src = prosrc(fn);
        expect([/recipe_catalog_clock c? ?where (c\.)?id = 1/.test(src),
          /recipe_catalog_clock[^;]*for (share|update|no key update)/i.test(src)], fn).toEqual([true, false]);
      }
    }],
  ])("%s", (_n, fn) => fn());
});
