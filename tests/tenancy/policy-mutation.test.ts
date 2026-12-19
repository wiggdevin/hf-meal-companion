// Refuses any non-local database before anything else runs (review r8).
import "./local-only";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, ensureUser, runSql } from "../helpers/supabase";
import manifest from "./table-ops.json";
import { build, ownerPredicate, purge, seed } from "./seed";
import type { Fixture } from "./fixtures";

type Policy = { table: string; name: string; cmd: string; hasUsing: boolean; hasCheck: boolean };
const entries = manifest as Record<string, { seed: string; owner: unknown }>;
const lit = (v: string) => `'${v.replace(/'/g, "''")}'`;
const policies: Policy[] = HAS_DB ? runSql(
  "select tablename || '|' || policyname || '|' || cmd || '|' || (qual is not null) || '|' || (with_check is not null) "
  + `from pg_policies where schemaname = 'public' and tablename = any(array[${Object.keys(entries).map((t) => `'${t}'`).join(",")}]) `
  + "order by 1").split("\n").filter(Boolean).map((l) => {
  const [table, name, cmd, u, c] = l.split("|");
  return { table, name, cmd, hasUsing: u === "true", hasCheck: c === "true" };
}) : [];
const counted = (body: string) => `do $$ declare n integer := 0; begin ${body} perform set_config('tenancy.reached', n::text, true);
  exception when others then perform set_config('tenancy.reached', '0', true); end $$;
  reset role; select current_setting('tenancy.reached')::integer;`;
const written = (stmt: string) => counted(`${stmt}; get diagnostics n = row_count;`);
function ownerFilter(table: string, b: string): string {
  const owner = entries[table].owner;
  if (owner === "user_id") return `user_id = '${b}'`;
  const fk = (owner as { fk: string }).fk;
  const keys = runSql(`select coalesce(string_agg(distinct ${fk}::text, ','), '') `
    + `from public.${table} where ${ownerPredicate(table, b)}`);
  return `${fk}::text = any(string_to_array('${keys}', ','))`;
}
function probeSql(p: Policy, actor: string, b: string, row: Fixture): string {
  const t = `public.${p.table}`;
  if (p.cmd === "SELECT" || p.cmd === "ALL") return counted(`select count(*) into n from ${t} where ${ownerFilter(p.table, b)};`);
  if (p.cmd === "INSERT") {
    const cols = Object.keys(row.row).join(", ");
    return written(`insert into ${t} (${cols}) select ${cols} from json_populate_record(null::${t}, ${lit(JSON.stringify(row.row))})`);
  }
  if (p.cmd === "UPDATE") { // no WHERE: a WHERE would invoke unchanged SELECT policy and hide B's rows
    const touch = row.touch(actor);
    const sets = Object.keys(touch).map((c) => `${c} = r.${c}`).join(", ");
    return written(`update ${t} set ${sets} from json_populate_record(null::${t}, ${lit(JSON.stringify(touch))}) r`);
  }
  return written(`delete from ${t}`);
}
describe.skipIf(!HAS_BRANCH || !HAS_DB)("policy mutation (spec 3.4)", () => {
  let [a, b] = ["", ""];
  beforeAll(async () => {
    [a, b] = (await Promise.all([ensureUser("a"), ensureUser("b")])).map((u) => u.id);
    await purge([a, b]);
    for (const [t, e] of Object.entries(entries)) if (policies.some((p) => p.table === t)) await seed(e.seed, b);
  });
  afterAll(async () => { await purge([a, b]); });
  it("finds at least one policy to weaken", () => { expect(policies.length).toBeGreaterThan(0); });
  it.each(policies.map((p) => [`${p.table}.${p.name} (${p.cmd})`, p] as const))(
    "%s: weakened, A's probe reaches B's rows", async (_name, p) => {
      const insertRow = await build(entries[p.table].seed, b);
      const clauses = [p.hasUsing ? "using (true)" : "", p.hasCheck ? "with check (true)" : ""].join(" ");
      const run = (mutate: boolean) => Number(runSql(`begin; ${mutate ? `alter policy "${p.name}" on public.${p.table} to
        authenticated ${clauses}; grant select, insert, update, delete on public.${p.table} to authenticated;` : ""}
        set local role authenticated; set local request.jwt.claims = '{"sub":"${a}","role":"authenticated"}';
        ${probeSql(p, a, b, insertRow)} rollback;`).split("\n").filter((l) => /^\d+$/.test(l)).pop());
      expect([run(false), run(true) > 0]).toEqual([0, true]);
    });
});
