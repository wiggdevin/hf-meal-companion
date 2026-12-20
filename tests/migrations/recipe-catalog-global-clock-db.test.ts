// W072 (20270105110100): single global recipe_catalog_clock row and preview staleness checks.
import "../tenancy/local-only";
import { afterAll, describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { account, catalogRevision, dropAccounts, userFood } from "../helpers/world-db";
import { cnt, firstRow, fnExec, ins, seq, tblPriv } from "./_mig-b-helpers";

const drops: (() => void)[] = [];
const [RPS, CAT, CLK] = ["public.recipe_plan_state", "public.catalog_food_revisions", "public.recipe_catalog_clock"];
const catRev = () => Number(runSql(`select rev from ${CLK} where id = 1`));
const accRev = (u: string) => Number(runSql(`select rev from ${RPS} where user_id = '${u}'`));
const addCat = () => { const r = catalogRevision(); drops.push(r.drop); return r; };
const versions = (us: string[]) => runSql(`select string_agg(user_id || ':' || rev || ':' || xmin, ',' order by user_id) ` +
  `from ${RPS} where user_id in (${us.map((u) => `'${u}'`).join(",")})`);
const accounts = (n: number) => seq(n, () => {
  const u = account(); runSql(`insert into ${RPS} (user_id, rev) values ('${u}', 1) on conflict (user_id) do nothing`); return u;
});
const store = (u: string, sRev: number) => runSql(`begin; set local request.jwt.claim.role = 'service_role'; ` +
  `set local request.jwt.claims = '{"role": "service_role"}'; select public.recipe_store_preview('${u}', 'recipe', ` +
  `'{"choices": [], "blockingIssues": []}'::jsonb, ${sRev}, now() + interval '10 minutes'); commit;`)
  .split("\n").find((l) => /^[0-9a-f-]{36}$/.test(l))!;
const accept = (u: string, p: string) => {
  try {
    runSql(`begin; set local role authenticated; set local request.jwt.claim.sub = '${u}'; ` +
      `set local request.jwt.claims = '{"sub": "${u}", "role": "authenticated"}'; ` +
      `select public.recipe_accept_preview('${p}', '${crypto.randomUUID()}', false); rollback;`); return "ok";
  } catch (e) { return String(e); }
};
describe.skipIf(!HAS_DB)("one global catalog clock (W072)", () => {
  afterAll(() => { dropAccounts(); for (const drop of drops.splice(0)) drop(); });
  it("N accounts and one catalog write change one row", () => {
    const [us, rev, r] = [accounts(6), catRev(), addCat()]; const before = versions(us);
    expect([catRev(), versions(us)]).toEqual([rev + 1, before]);
    runSql(`update ${CAT} set description = 'W072 bread' where id = ${r.id}`);
    expect([catRev(), versions(us)]).toEqual([rev + 2, before]);
  });
  it("moves the catalog rev once per transaction, however many catalog statements it runs", () => {
    const [r, rev] = [addCat(), catRev()];
    runSql(`begin; update ${CAT} set description = 'W072 a' where id = ${r.id}; ` +
      `update ${CAT} set description = 'W072 b' where id = ${r.id}; commit;`);
    expect(catRev()).toBe(rev + 1);
  });
  it("global allergen evidence and a catalog ref move the clock; an account's own rows move only that account", () => {
    const [us, evRev] = [accounts(3), addCat()]; const before = versions(us);
    const key = `catalog_revision:${evRev.id}`; let rev = catRev();
    runSql(ins("public.food_allergen_evidence", "food_key, allergen, level, source", `'${key}', 'peanut', 'no_evidence', 'ingredients'`));
    drops.unshift(() => runSql(`delete from public.food_allergen_evidence where food_key = '${key}'`));
    expect([catRev(), versions(us)]).toEqual([rev + 1, before]);
    const food = runSql(`select catalog_food_id from ${CAT} where id = ${addCat().id}`); rev = catRev();
    const ref = firstRow(`insert into public.food_refs (kind, catalog_food_id) values ('catalog', ${food}) returning id`);
    drops.unshift(() => runSql(`delete from public.food_refs where id = '${ref}'`));
    expect([catRev(), versions(us)]).toEqual([rev + 1, before]);
    const [owner] = us; const ownerRev = accRev(owner); rev = catRev(); userFood(owner, "W072 oats");
    expect([accRev(owner) > ownerRev, catRev(), versions(us.slice(1))])
      .toEqual([true, rev, before.split(",").filter((v) => !v.startsWith(owner)).join(",")]);
  });
  it("stores the sum, records the catalog part, and refuses a sum from before a catalog write", () => {
    const [u] = accounts(1); const sum = accRev(u) + catRev(); const p = store(u, sum);
    expect(runSql(`select state_rev || ':' || catalog_rev from public.recipe_plan_previews where id = '${p}'`))
      .toBe(`${sum}:${catRev()}`);
    addCat(); expect(() => store(u, sum)).toThrow(/stale preview/); expect(() => store(u, accRev(u))).toThrow(/stale preview/);
  });
  it("an accept goes stale on a catalog write, and only then", () => {
    const [u] = accounts(1); expect(accept(u, store(u, accRev(u) + catRev()))).not.toMatch(/stale preview/);
    const stale = store(u, accRev(u) + catRev()); addCat(); expect(accept(u, stale)).toMatch(/stale preview/);
  });
  it("the clock is one row, readable by a signed-in user, written only by its triggers", () => {
    expect([runSql(`select ${cnt(CLK, "true")}`), runSql(`select ${tblPriv("authenticated", CLK, "select")} || ':' || ` +
      `${tblPriv("authenticated", CLK, "update")} || ':' || ${fnExec("authenticated", "public._recipe_catalog_bump()")}`),
      runSql("select count(*) from pg_proc where prosrc like " +
        "'%update public.recipe_plan_state set rev = rev + 1 where user_id is not null%'")])
      .toEqual(["1", "true:false:false", "0"]);
  });
});
