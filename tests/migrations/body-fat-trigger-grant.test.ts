/** 20261116090000: body-fat provenance trigger is internal (local-only). */
import "../tenancy/local-only";
import { describe, expect, it } from "vitest";
import { HAS_BRANCH, HAS_DB, ensureUser, runSql } from "../helpers/supabase";
import { migPair, readMig, sqlCode } from "./_sql-read";
import { hasAll, privSql } from "./_mig-a-helpers";

const NAME = "20261116090000_body_fat_trigger_revoke"; const FN = "user_settings_body_fat_provenance()";
const [UP, DOWN] = migPair(`${NAME}.sql`);
const probe = (owner: string) => [`select 'auth_exec:' || ${privSql("authenticated", FN, "execute")};`,
  `select 'anon_exec:' || ${privSql("anon", FN, "execute")};`,
  `insert into user_settings (user_id,first_opened_at) values ('${owner}',now()) on conflict (user_id) do nothing;`,
  `create temp table fired_probe on commit drop as select '${owner}'::uuid as user_id;`,
  "update user_settings s set body_fat_pct=20,body_fat_source='dexa',body_fat_measured_on=current_date " +
    "from fired_probe p where s.user_id=p.user_id;",
  "select set_config('request.jwt.claims',json_build_object('sub',user_id,'role','authenticated')::text,true) from fired_probe;",
  "grant update on user_settings to authenticated; create policy user_settings_test_update on user_settings for update " +
    "to authenticated using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));",
  "set local role authenticated; update user_settings set body_fat_pct=21 where user_id=(select auth.uid()); reset role;",
  "select 'fired:' || (select s.body_fat_source is null from user_settings s join fired_probe p on p.user_id=s.user_id);"].join("\n");
describe(`${NAME}.sql`, () => {
  it("revokes from public, anon, authenticated and down never re-grants", () => {
    expect(UP).toContain(`revoke all on function public.${FN} from public, anon, authenticated;`);
    expect(sqlCode(DOWN)).not.toMatch(/grant[^;]*(authenticated|anon|public)/i);
  });
});
describe.skipIf(!(HAS_DB && HAS_BRANCH))("the body-fat provenance trigger after the revoke", () => {
  it("is not executable by authenticated or anon, and still fires on a write", async () => {
    const owner = (await ensureUser("a")).id;
    const has = runSql(`select 'has_fn:' || (to_regprocedure('public.${FN}') is not null);`).includes("has_fn:true");
    hasAll(runSql(["begin;", has ? "" : readMig("20261028090000_body_fat_provenance.sql"), UP, probe(owner), "rollback;"].join("\n")),
      ["auth_exec:false", "anon_exec:false", "fired:true"]);
  });
});
