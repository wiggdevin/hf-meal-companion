/** Phase 18 W4: `catalog_food_inputs` (local-only; writes rolled back). */
import "../tenancy/local-only";
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { migPair, readMig, sqlCode } from "./_sql-read";
import { expectTimeouts, hasAll } from "./_mig-a-helpers";

const [UP, DOWN] = migPair("20261214100000_catalog_food_inputs.sql");
const VALIDATE = readMig("20261214100100_catalog_food_inputs_validate.sql");
const REPLACE = readMig("20261214100200_catalog_replace_food_inputs.sql");
const [CI, T, FN] = ["catalog_food_inputs", "public.catalog_food_inputs", "public.catalog_replace_food_inputs"];

describe("20261214100000 / 20261214100100 catalog_food_inputs (text)", () => {
  it("is live-safe, fndds-only, RLS-forced, service_role writable, and drops only its table", () => {
    expectTimeouts([UP, VALIDATE, DOWN]);
    const [c, r, d] = [sqlCode(UP), sqlCode(REPLACE), sqlCode(DOWN)];
    const added = [...c.matchAll(/add constraint (\w+)[\s\S]*?;/g)];
    expect(added.map((m) => m[1]).sort()).toEqual(["catalog_food_inputs_grams", "catalog_food_inputs_input_fk",
      "catalog_food_inputs_revision_fk", "catalog_food_inputs_seq", "catalog_food_inputs_source"]);
    for (const m of added) { expect(m[0]).toMatch(/not valid;$/); expect(sqlCode(VALIDATE)).toContain(`validate constraint ${m[1]};`); }
    expect(sqlCode(VALIDATE)).not.toMatch(/\b(create|drop|insert|update|delete)\b/i);
    hasAll(c, ["source text not null default 'fndds'", "estimated boolean not null default true", "check (source in ('fndds'))",
      "force row level security", "for select to authenticated using (true)", `revoke all on table ${T} from public, anon, authenticated`,
      `grant all on table ${T} to service_role`, "references public.catalog_food_revisions(id) on delete cascade"]);
    expect(c).not.toMatch(/jev/i);
    expect(REPLACE).toContain("set local lock_timeout = '3s';");
    expect(r).toMatch(/r\.is_active\s+for share/);
    hasAll(r, ["security invoker", `revoke all on function ${FN}(bigint[], jsonb) from public, anon, authenticated`,
      `grant execute on function ${FN}(bigint[], jsonb) to service_role`]);
    expect(r.indexOf(`delete from ${T}`)).toBeLessThan(r.indexOf(`insert into ${T}`));
    expect(d).toMatch(/^\s*drop table if exists public\.catalog_food_inputs;\s*$/m);
    expect(d.match(/\bdrop\b/g)).toHaveLength(1);
  });
});

const FIXTURE = `insert into catalog_versions (source,version_label) values ('fdc_fndds','w4-test'),('fdc_sr_legacy','w4-test');
  insert into catalog_foods (source,source_id) values ('fdc_fndds','w4-dish'),('fdc_sr_legacy','w4-input');
  insert into catalog_food_revisions (description,catalog_food_id,catalog_version_id,quality_class,content_hash,is_active)
    select 'W4 dish',f.id,v.id,'survey','w4',true from catalog_foods f
    join catalog_versions v on v.source=f.source and v.version_label='w4-test' where f.source_id='w4-dish';
  create temp table w4 on commit drop as select
    (select r.id from catalog_food_revisions r join catalog_foods f on f.id=r.catalog_food_id where f.source_id='w4-dish') as rev,
    (select id from catalog_foods where source_id='w4-input') as input;
  grant select on w4 to authenticated, anon, service_role;`;
const ins = (g: string, extra = "", inp = "input") => `insert into ${CI} ` +
  `(food_revision_id,seq,input_catalog_food_id,grams${extra ? ",source" : ""}) select rev,1,${inp},${g}${extra} from w4;`;
const tx = (sql: string) => runSql(`begin; ${FIXTURE} ${sql} rollback;`).split("\n").filter((l) => l !== "ROLLBACK").pop() ?? "";
const item = (seq: number, g: number, rev = "(select rev from w4)") => `jsonb_build_object('food_revision_id',${rev},'seq',${seq},` +
  `'input_catalog_food_id',(select input from w4),'grams',${g},'source','fndds','estimated',true)`;
const call = (rows: string) => `select catalog_replace_food_inputs(array[(select rev from w4)], jsonb_build_array(${rows}));`;
const sw = (exc: string, rows: string) =>
  `do $$ begin perform catalog_replace_food_inputs(array[(select rev from w4)], jsonb_build_array(${rows})); ` +
  `exception when ${exc} then null; end $$;`;
const stored = `select string_agg(seq || ':' || grams,',' order by seq) from ${CI}, w4 where food_revision_id=w4.rev;`;
const old = `insert into ${CI} (food_revision_id,seq,input_catalog_food_id,grams) select rev,s,input,7 from w4, generate_series(1,3) s;`;

describe.skipIf(!HAS_DB)("catalog_food_inputs on the migrated schema", () => {
  it("validates constraints, enforces RLS/defaults/cascade, round-trips, and tests replace RPC atomicity", () => {
    expect(runSql(`select string_agg(conname || ':' || convalidated,',' order by conname) from pg_constraint ` +
      `where conrelid='${T}'::regclass`)).toBe("catalog_food_inputs_grams:true,catalog_food_inputs_input_fk:true," +
      "catalog_food_inputs_pkey:true,catalog_food_inputs_revision_fk:true,catalog_food_inputs_seq:true,catalog_food_inputs_source:true");
    expect(runSql(`select relrowsecurity::text || relforcerowsecurity::text from pg_class where oid='${T}'::regclass`)).toBe("truetrue");
    expect(tx(`${ins("40")} select source || ':' || estimated from ${CI}, w4 where food_revision_id=w4.rev;`)).toBe("fndds:true");
    for (const [sql, err] of [[ins("40", ",'jev'"), /catalog_food_inputs_source/], [ins("0"), /catalog_food_inputs_grams/],
      [ins("40", "", "-1"), /catalog_food_inputs_input_fk/]] as const) expect(() => tx(sql)).toThrow(err);
    expect(tx(`${ins("40")} delete from catalog_food_revisions where id=(select rev from w4); ` +
      `select count(*) from ${CI}, w4 where food_revision_id=w4.rev;`)).toBe("0");
    expect(tx(`${ins("40")} set local role authenticated; select count(*) from ${CI}, w4 where food_revision_id=w4.rev;`)).toBe("1");
    expect(() => tx(`set local role authenticated; ${ins("40")}`)).toThrow(/permission denied for table catalog_food_inputs/);
    expect(() => tx(`set local role anon; select count(*) from ${CI};`)).toThrow(/permission denied for table catalog_food_inputs/);
    expect(tx(`set local role service_role; ${ins("40")} select 'ok';`)).toBe("ok");
    expect(runSql(`begin; ${DOWN} select coalesce(to_regclass('${T}')::text,'gone'); ${UP} ${VALIDATE} ` +
      `select to_regclass('${T}')::text; rollback;`)).toMatch(/gone[\s\S]*catalog_food_inputs/);
    expect(tx(`${old} ${call(`${item(1, 5)},${item(2, 6)}`)} ${stored}`)).toBe("1:5,2:6");
    expect(tx(`${old} ${sw("check_violation", `${item(1, 5)},${item(2, 0)}`)} ${stored}`)).toBe("1:7,2:7,3:7");
    expect(() => tx(`${old} ${call(item(1, 5, "-1"))}`)).toThrow(/outside the batch/);
    expect(() => tx(`set local role authenticated; ${call(item(1, 5))}`))
      .toThrow(/permission denied for function catalog_replace_food_inputs/);
    const off = "update catalog_food_revisions set is_active=false where id=(select rev from w4);";
    expect(() => tx(`${old} ${off} ${call(item(1, 5))}`)).toThrow(/named revisions are not active/);
    expect(tx(`${old} ${off} ${sw("object_not_in_prerequisite_state", item(1, 5))} ${stored}`)).toBe("1:7,2:7,3:7");
  });
});
