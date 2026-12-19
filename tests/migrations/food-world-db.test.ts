/** Phase 18 W2b: food-world switch and condition review on the migrated schema (local-only). */
import "../tenancy/local-only";
import { afterAll, describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { account, asUser, asUserWithSettingsGrant, dropAccounts, marker, world } from "../helpers/world-db";

const open = (u: string) => runSql(`update public.user_settings set food_world='open' where user_id='${u}'`);
const cond = (u: string, c: string) =>
  asUser(u, `update public.constraint_profiles set conditions='${c}',rev=rev+1 where user_id='${u}'`);
const confirm = (u: string, k: string) =>
  runSql(`insert into public.food_world_condition_confirmations (user_id,condition_key,choice) values ('${u}','${k}','pack')`);
const clear = (u: string) => runSql(`update public.constraint_profiles set condition_review_required=false where user_id='${u}'`);
describe.skipIf(!HAS_DB)("food world on the migrated schema (W2b)", () => {
  afterAll(dropAccounts);
  it("guards food_world as server-written and enforces condition review lifecycle", () => {
    const [a, b, c] = [account(), account(), account()];
    const sql = `update public.user_settings set food_world='open' where user_id='${a}'`;
    expect(() => asUser(a, sql)).toThrow(/permission denied for table user_settings/);
    expect(() => asUserWithSettingsGrant(a, sql)).toThrow(/food_world is server-written/);
    expect(world(a)).toBe("closed"); open(a); cond(a, "{\"Celiac  disease\"}");
    expect([world(a), marker(a)]).toEqual(["closed", "t"]); clear(a); expect(marker(a)).toBe("t");
    expect(() => open(a)).toThrow(/condition_review/); confirm(a, "celiac disease"); clear(a); open(a);
    expect([world(a), marker(a)]).toEqual(["open", "f"]); cond(b, "{Celiac}"); confirm(b, "celiac"); open(b);
    expect([world(b), marker(b)]).toEqual(["open", "f"]); cond(b, "{}");
    expect([runSql(`select count(*) from public.food_world_condition_confirmations where user_id='${b}'`), world(b), marker(b)])
      .toEqual(["0", "open", "f"]);
    cond(b, "{celiac}"); expect([world(b), marker(b)]).toEqual(["closed", "t"]);
    cond(c, "{celiac}"); expect([world(c), marker(c)]).toEqual(["closed", "f"]);
  });
});
