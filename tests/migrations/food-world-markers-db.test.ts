/** W13 (D14): 20261227090100 `food_world_set_at` / `food_world_default_due_at` markers (local-only). */
import "../tenancy/local-only";
import { afterAll, describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { account, asUser, asUserWithSettingsGrant, dropAccounts } from "../helpers/world-db";

const marks = (u: string) => runSql(`select coalesce(onboarded_at::text,'-') || '|' || coalesce(food_world_default_due_at::text,'-') ` +
  `|| '|' || coalesce(food_world_set_at::text,'-') from public.user_settings where user_id='${u}'`).split("|");
const upd = (u: string, set: string) => `update public.user_settings set ${set} where user_id='${u}'`;
const ERR = /food world markers are server-written/;
describe.skipIf(!HAS_DB)("food world markers on the migrated schema (W13)", () => {
  afterAll(dropAccounts);
  it("stamps default due on onboarding, preserves on re-onboard, and restricts marker writes to server", () => {
    const [a, b, c, d] = [account(), account(), account(), account()]; expect(marks(a)).toEqual(["-", "-", "-"]);
    const rev = runSql(`select rev from public.user_settings where user_id='${a}'`);
    asUser(a, `select public.apply_sync_op('${a}',jsonb_build_object('op_id',gen_random_uuid(),'entity','user_settings',` +
      `'entity_id','settings','kind','update','base_rev',${rev},'payload',jsonb_build_object('onboarded_at',now()),'client_ts',now()))`);
    const [onboarded, due, set] = marks(a); expect([onboarded !== "-", due !== "-", set]).toEqual([true, true, "-"]);
    runSql(upd(b, "onboarded_at=now()")); const first = marks(b)[1];
    runSql(upd(b, "onboarded_at=null")); runSql(upd(b, "onboarded_at=now()+interval '1 day'"));
    expect(marks(b)[1]).toBe(first); runSql(upd(c, "meals_per_day=4")); expect(marks(c)[1]).toBe("-");
    const setSql = upd(d, "food_world_set_at=now()");
    expect(() => asUser(d, setSql)).toThrow(/permission denied for table user_settings/);
    expect(() => asUserWithSettingsGrant(d, setSql)).toThrow(ERR);
    expect(() => asUserWithSettingsGrant(d, upd(d, "food_world_default_due_at=now()"))).toThrow(ERR);
    runSql(upd(d, "onboarded_at=now()")); expect(() => asUserWithSettingsGrant(d, upd(d, "food_world_default_due_at=null"))).toThrow(ERR);
    runSql(`begin; set local role service_role; ${setSql}; commit;`); expect(marks(d)[2]).not.toBe("-");
  });
});
