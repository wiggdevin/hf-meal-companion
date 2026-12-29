/** `_sync_upsert` stores `user_settings.activity_prompt_dismissed_until` (writes rolled back). */
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { migPair, sqlCode } from "./_sql-read";

const NAME = "20270203090000_sync_activity_prompt_dismissal.sql";
const DEF = "pg_get_functiondef('public._sync_upsert(uuid,text,text,jsonb,integer)'::regprocedure)";
const REVOKE = "revoke execute on function public._sync_upsert(uuid, text, text, jsonb, integer)\n  from public, anon, authenticated;";

describe("activity prompt dismissal sync migration (static)", () => {
  it("is live-safe, patches only _sync_upsert and keeps it service_role only", () => {
    for (const sql of migPair(NAME)) {
      const code = sqlCode(sql);
      expect(code).toContain("set local lock_timeout = '3s';");
      expect(code).toContain(REVOKE);
      expect(code).not.toMatch(/alter table|create table|grant execute[^;]*(authenticated|anon)/);
    }
  });
});

describe.skipIf(!HAS_DB)("activity prompt dismissal through apply_sync_op (rolled back)", () => {
  const [a, b] = ["00000000-0000-4000-8000-0000000ac701", "00000000-0000-4000-8000-0000000ac702"];
  const seed = ["begin;", "set local timezone = 'UTC';",
    `insert into auth.users (id,email) values ('${a}','prompt-a@meal-companion.test'), ('${b}','prompt-b@meal-companion.test');`];
  const call = (user: string, n: number, payload: unknown) =>
    `apply_sync_op('${user}', jsonb_build_object('op_id', '00000000-0000-4000-8000-000000ac7${100 + n}', ` +
    `'entity', 'user_settings', 'entity_id', 'settings', 'client_ts', now(), 'payload', '${JSON.stringify(payload)}'::jsonb, ` +
    `'kind', case when exists (select 1 from user_settings where user_id='${user}') then 'update' else 'create' end, ` +
    `'base_rev', (select rev from user_settings where user_id='${user}')))`;
  const send = (l: string, user: string, n: number, payload: unknown) => `select '${l}:' || (${call(user, n, payload)}->>'status');`;
  // What the phone pulls back.
  const pulled = (l: string, user = a) =>
    `select '${l}:' || coalesce(_sync_current('${user}','user_settings','settings')->>'activity_prompt_dismissed_until','none');`;

  it("stores it for one account, keeps it for a phone without the key, clears it on null", () => {
    const until = "2041-03-04T18:00:00+00:00";
    const out = runSql([...seed, send("b_create", b, 1, { meals_per_day: 3 }),
      send("a_create", a, 2, { activity_prompt_dismissed_until: until }), pulled("created"),
      send("older", a, 3, { meals_per_day: 4 }), pulled("older_keeps"),
      send("later", a, 4, { activity_prompt_dismissed_until: "2041-04-01T00:00:00Z" }), pulled("updated"),
      // Offline replay of an op the server already applied.
      `select 'replay:' || (apply_sync_op('${a}', (select jsonb_build_object('op_id', '00000000-0000-4000-8000-000000ac7102', ` +
        `'entity', 'user_settings', 'entity_id', 'settings', 'kind', 'create', 'base_rev', null, 'client_ts', now(), ` +
        `'payload', '${JSON.stringify({ activity_prompt_dismissed_until: until })}'::jsonb)))->>'status');`, pulled("after_replay"),
      pulled("b_untouched", b),
      `do $t$ begin perform ${call(a, 5, { activity_prompt_dismissed_until: "not a date" })}; ` +
        "perform set_config('test.bad','accepted',true); exception when invalid_datetime_format then " +
        "perform set_config('test.bad','refused',true); end $t$;",
      "select 'bad:' || current_setting('test.bad');", pulled("after_bad"),
      send("clear", a, 6, { activity_prompt_dismissed_until: null }), pulled("cleared"), "rollback;"].join("\n")).split("\n");
    expect(out.filter((l) => /^[a-z_]+:/.test(l))).toEqual(["b_create:applied", "a_create:applied", "created:2041-03-04T18:00:00+00:00",
      "older:applied", "older_keeps:2041-03-04T18:00:00+00:00", "later:applied", "updated:2041-04-01T00:00:00+00:00",
      "replay:duplicate", "after_replay:2041-04-01T00:00:00+00:00", "b_untouched:none", "bad:refused",
      "after_bad:2041-04-01T00:00:00+00:00", "clear:applied", "cleared:none"]);
  });

  it("changes only its three parts: down then up restores the function byte for byte, and a rerun is a no-op", () => {
    const [up, down] = migPair(NAME);
    const out = runSql(["begin;", `select set_config('test.def', ${DEF}::text, true);`, down,
      `select 'down_clean:' || (position('activity_prompt' in ${DEF}) = 0);`, down, up,
      `select 'roundtrip:' || (${DEF}::text = current_setting('test.def'));`, up,
      `select 'rerun:' || (${DEF}::text = current_setting('test.def'));`,
      `select 'acl:' || has_function_privilege('authenticated', 'public._sync_upsert(uuid,text,text,jsonb,integer)', 'execute');`,
      "rollback;"].join("\n")).split("\n");
    expect(out.filter((l) => /^[a-z_]+:(true|false)$/.test(l))).toEqual(["down_clean:true", "roundtrip:true", "rerun:true", "acl:false"]);
  });
});
