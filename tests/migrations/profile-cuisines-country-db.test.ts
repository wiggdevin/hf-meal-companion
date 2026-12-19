// Phase 18 W5: profile_cuisines_country migrations — static safety and rolled-back round trip.
import { describe, expect, it } from "vitest";
import { HAS_DB } from "../helpers/supabase";
import { expectLiveSafe, ins, readDown, readMig, seedUsers, sqlCode, tx, txLines } from "./_mig-b-helpers";

const NAMES = ["20261217090000_profile_cuisines_country", "20261217090100_profile_cuisines_country_validate",
  "20261217090200_profile_sync_cuisines_country"];
const LATER = ["20261220090000_taste_chip_receipts", "20261220090100_coach_undo_taste_mode",
  "20261220090200_coach_undo_taste_mode_validate"];
const MASCOT = ["20261225090000_user_settings_mascot", "20261225090010_user_settings_mascot_validate"];
const COMPANIONS = ["20270107090000_user_settings_companions_hidden", "20270107090100_user_settings_companions_hidden_validate"];
const [up, down] = [(n: string) => readMig(`${n}.sql`), (n: string) => readDown(`${n}.down.sql`)];
const unwind = () => [...[...COMPANIONS].reverse(), ...[...MASCOT].reverse(), ...[...LATER].reverse(),
  NAMES[2], NAMES[1], NAMES[0]].map(down);
describe("profile_cuisines_country migrations (static)", () => {
  it("are live-safe: lock and statement timeouts, a constant default, checks added NOT VALID then validated", () => {
    for (const n of NAMES) expectLiveSafe(up(n));
    const [cols, val] = [sqlCode(up(NAMES[0])), sqlCode(up(NAMES[1]))];
    expect(cols).toContain("add column cuisines text[] default '{}';"); expect(cols).toContain("add column country_code text;");
    expect(cols.match(/\) not valid;/g)).toHaveLength(3);
    expect(cols).not.toMatch(/\bvalidate constraint\b|set not null|\bupdate public\.user_settings\b/);
    for (const c of ["user_settings_cuisines_valid", "user_settings_country_code_check", "user_settings_diet_prefs_taste_check"]) {
      expect(val).toContain(`validate constraint ${c};`);
    }
    expect(val).toContain("alter column cuisines set not null;");
  });
  it("adds no state, region, race or ethnicity column", () => {
    for (const n of NAMES) expect(sqlCode(up(n))).not.toMatch(/add column [a-z_]*(state|region|race|ethnic)/i);
  });
  it("keeps the _sync_upsert grant at service_role only", () => {
    const sync = sqlCode(up(NAMES[2]));
    expect(sync).toContain("revoke execute on function public._sync_upsert(uuid, text, text, jsonb, integer)\n" +
      "  from public, anon, authenticated;");
    expect(sync).not.toMatch(/grant execute[^;]*_sync_upsert[^;]*(authenticated|anon)/);
  });
  it("has a down file for each, and the column down refuses to drop chosen answers", () => {
    for (const n of NAMES) expect(down(n).length).toBeGreaterThan(0);
    expect(down(NAMES[0])).toContain("app.allow_down_data_loss");
  });
});
describe.skipIf(!HAS_DB)("profile_cuisines_country migrations (database, rolled back)", () => {
  const owner = "00000000-0000-4000-8000-0000000005a5";
  const seed = [seedUsers([[owner, "w5-migration@meal-companion.test"]]),
    ins("public.user_settings", "user_id, first_opened_at, cuisines, country_code", `'${owner}', now(), '{korean}', 'US'`)];
  const fnDef = "pg_get_functiondef('public._sync_upsert(uuid,text,text,jsonb,integer)'::regprocedure)";
  const chk = (k: string, expr: string) => `select '${k}:' || (${expr});`;
  it("the column down refuses while an account has chosen a cuisine or a country", () =>
    expect(() => tx(...seed, ...unwind())).toThrow(/accounts have chosen cuisines or a country/));
  it("steps down and up again in order; defaults, NOT NULL and the sync patch come back", () => {
    const out = txLines(/^[a-z_]+:(true|false)$/, ...seed, "set local app.allow_down_data_loss = 'on';",
      `select set_config('test.pre_mascot_def', ${fnDef}::text, true);`, ...unwind(),
      chk("dropped", "not exists (select 1 from information_schema.columns where table_name = 'user_settings' " +
        "and column_name in ('cuisines', 'country_code'))"),
      chk("sync_clean", `position('cuisines' in ${fnDef}) = 0`), ...NAMES.map(up), ...LATER.map(up),
      chk("later_back", "to_regclass('public.taste_chip_holds') is not null and exists " +
        "(select 1 from pg_trigger where tgname = 'taste_chip_holds_release')"),
      chk("defaults", `select cuisines = '{}' and country_code is null from public.user_settings where user_id = '${owner}'`),
      chk("not_null", "select is_nullable = 'NO' from information_schema.columns " +
        "where table_name = 'user_settings' and column_name = 'cuisines'"),
      chk("sync", `position('cuisines_null' in ${fnDef}) > 0`), ...MASCOT.map(up), ...COMPANIONS.map(up),
      chk("mascot_default", `select mascot = 'sprout' from public.user_settings where user_id = '${owner}'`),
      chk("mascot_roundtrip", `${fnDef}::text = current_setting('test.pre_mascot_def')`));
    expect(out).toEqual(["dropped:true", "sync_clean:true", "later_back:true", "defaults:true", "not_null:true",
      "sync:true", "mascot_default:true", "mascot_roundtrip:true"]);
  });
});
