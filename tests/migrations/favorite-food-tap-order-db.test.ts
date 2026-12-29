/** `apply_sync_op` ignores a food star or unstar tapped before the one already held (writes rolled back, except the two-writers case, which commits and then deletes its account). */
import "../tenancy/local-only";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { HAS_DB, pgEnvFromUrl, runSql } from "../helpers/supabase";
import { migPair, sqlCode } from "./_sql-read";

const NAME = "20270203090200_favorite_food_tap_order.sql";
const FN = "'public.apply_sync_op(uuid,jsonb)'";
const DEF = `pg_get_functiondef(${FN}::regprocedure)`;
const UPSERT = "pg_get_functiondef('public._sync_upsert(uuid,text,text,jsonb,integer)'::regprocedure)";
const acl = (role: string) => `has_function_privilege('${role}', ${FN}, 'execute')`;

const runSqlAsync = (sql: string) => promisify(execFile)("psql", ["-v", "ON_ERROR_STOP=1", "-At", "-c", sql],
  { env: { ...process.env, ...pgEnvFromUrl(process.env.SUPABASE_TEST_DB_URL!) } });

describe("favorite food tap order migration (static)", () => {
  it("is live-safe, keeps the grants and names no food-safety table", () => {
    for (const sql of migPair(NAME)) {
      const code = sqlCode(sql);
      expect(code).toContain("set local lock_timeout = '3s';");
      expect(code).toContain("revoke execute on function public.apply_sync_op(uuid, jsonb) from public, anon;");
      expect(code).not.toMatch(/user_food_prefs|food_membership|_sync_upsert|_sync_tombstone|grant execute[^;]*anon/);
    }
  });
});

describe.skipIf(!HAS_DB)("favorite taps through apply_sync_op (local database only)", () => {
  const [a, b] = ["00000000-0000-4000-8000-000000015a01", "00000000-0000-4000-8000-000000015a02"];
  const food = "00000000-0000-4000-8000-000000015f00";
  const at = (minute: number) => `2020-05-01T10:${String(minute).padStart(2, "0")}:00+00:00`;
  const seed = ["begin;", "set local timezone = 'UTC';",
    `insert into auth.users (id,email) values ('${a}','tap-a@meal-companion.test'), ('${b}','tap-b@meal-companion.test');`,
    `insert into user_foods (id,user_id,name,kind,per_100g,rev) values ('${food}','${a}','Oats','custom','{}',1);`,
    `select set_config('test.ref', get_or_create_food_ref('${a}','user',null,'${food}')::text, true);`,
    `insert into user_foods (id,user_id,name,kind,per_100g,rev) values ('${food.slice(0, -1)}1','${b}','Oats','custom','{}',1);`,
    `select set_config('test.ref_b', get_or_create_food_ref('${b}','user',null,'${food.slice(0, -1)}1')::text, true);`];
  const ref = (user: string) => `current_setting('test.${user === a ? "ref" : "ref_b"}')`;
  /** `tap` null is a phone that sends no tap time. */
  const send = (label: string, n: number, kind: string, base: number | null, tap: string | null, user = a) =>
    `select '${label}:' || concat_ws(',', r->>'status', r->>'stale_tap') from (select apply_sync_op('${user}', jsonb_build_object(` +
    `'op_id', '00000000-0000-4000-8000-000000015c${String(n).padStart(2, "0")}', 'entity', 'favorites_foods', 'entity_id', ${ref(user)}, ` +
    `'kind', '${kind}', 'base_rev', ${base ?? "null"}::int, 'client_ts', now(), 'payload', ` +
    `jsonb_strip_nulls(jsonb_build_object('tap_at', ${tap ? `'${tap}'` : "null"}::text)) || ` +
    `${kind === "create" ? `jsonb_build_object('food_ref_id', ${ref(user)}, 'sort', 1)` : "'{}'::jsonb"})) as r) x;`;
  const row = (label: string, user = a) =>
    `select '${label}:' || coalesce((select concat_ws(',', case when deleted_at is null then 'on' else 'off' end, rev, ` +
    `case when tapped_at = now() then 'now' else coalesce(to_char(tapped_at, 'MI'), '-') end) from favorites_foods ` +
    `where user_id = '${user}'), 'none');`;
  const run = (lines: string[]) => runSql([...seed, ...lines, "rollback;"].join("\n")).split("\n").filter((l) => /^[a-z0-9_]+:/.test(l));

  it("ignores an older tap, keeps a newer or equal one, and leaves the other account alone", () => {
    expect(run([
      send("b_star", 1, "create", null, at(1), b),
      send("star", 2, "create", null, at(2)), row("starred"),
      send("unstar", 3, "delete", 1, at(10)), row("unstarred"),
      // An offline phone's star (create) and re-star (restore), tapped before that unstar.
      send("old_create", 4, "create", null, at(5)), send("old_restore", 5, "restore", 1, at(5)),
      send("old_again", 5, "restore", 1, at(5)), row("still_off"),
      `select 'no_log:' || count(*) from change_log where user_id = '${a}';`,
      // An equal tap time is not older: an ordinary conflict, and the re-sent op applies.
      send("equal", 6, "restore", 1, at(10)), send("resent", 7, "restore", 2, at(10)), row("resent_row"),
      send("replay", 7, "restore", 2, at(10)),
      // Older than the stored tap is ignored even when made on the current row.
      send("older_same_base", 8, "delete", 3, at(1)), send("unstar_again", 9, "delete", 3, at(12)), row("unstar_again_row"),
      send("agrees", 10, "delete", 1, at(20)), row("agrees_row"),
      // The recorded unstar changed no rev; a re-star tapped before it still loses.
      send("older_than_agreed", 11, "restore", 4, at(15)),
      send("future", 12, "restore", 4, "2999-01-01T00:00:00Z"), row("clamped"),
      // A replay of an applied op stays a duplicate after later taps, whatever tap time it carried.
      send("late_replay", 3, "delete", 1, at(10)), send("future_replay", 12, "restore", 4, "2999-01-01T00:00:00Z"), row("replayed"),
      row("b_row", b),
    ])).toEqual(["b_star:applied", "star:applied", "starred:on,1,02", "unstar:applied", "unstarred:off,2,10",
      "old_create:conflict,true", "old_restore:conflict,true", "old_again:conflict,true", "still_off:off,2,10",
      "no_log:2", "equal:conflict", "resent:applied", "resent_row:on,3,10", "replay:duplicate",
      "older_same_base:conflict,true", "unstar_again:applied", "unstar_again_row:off,4,12", "agrees:deleted", "agrees_row:off,4,20",
      "older_than_agreed:conflict,true", "future:applied", "clamped:on,5,now", "late_replay:duplicate", "future_replay:duplicate", "replayed:on,5,now",
      "b_row:on,1,01"]);
  });

  it("treats a phone that sends no tap time as before", () => {
    expect(run([
      send("star", 1, "create", null, at(30)), send("old_phone_stale", 2, "restore", 9, null), row("kept"),
      send("old_phone_conflict", 3, "delete", 9, null), send("old_phone_unstar", 4, "delete", 1, null), row("cleared"),
      send("old_phone_create", 5, "create", null, null), send("new_phone", 6, "restore", 2, at(1)), row("applied"),
    ])).toEqual(["star:applied", "old_phone_stale:applied", "kept:on,1,30", "old_phone_conflict:conflict",
      "old_phone_unstar:applied", "cleared:off,2,-", "old_phone_create:conflict", "new_phone:applied", "applied:on,3,01"]);
  });

  it("leaves an Avoid mark alone, puts the tap time on the change feed and refuses a malformed one", () => {
    const avoid = (label: string, n: number, kind: string, base: number | null) =>
      `select '${label}:' || concat_ws(',', r->>'status', r->>'stale_tap') from (select apply_sync_op('${a}', jsonb_build_object(` +
      `'op_id', '00000000-0000-4000-8000-000000015e0${n}', 'entity', 'user_food_prefs', 'entity_id', ${ref(a)}, 'kind', '${kind}', ` +
      `'base_rev', ${base ?? "null"}::int, 'client_ts', now(), 'payload', jsonb_build_object('tap_at', '2000-01-01T00:00:00Z', ` +
      `'food_ref_id', ${ref(a)}, 'status', 'avoid'))) as r) x;`;
    expect(run([
      avoid("avoid", 1, "create", null), avoid("avoid_stale_base", 2, "update", 9), avoid("avoid_update", 3, "update", 1),
      `select 'mark:' || status || ',' || rev from user_food_prefs where user_id = '${a}';`,
      send("star", 1, "create", null, at(2)),
      `select 'fed:' || to_char((current->>'tapped_at')::timestamptz, 'MI') from change_log where user_id = '${a}' and entity = 'favorites_foods';`,
      `do $t$ begin perform apply_sync_op('${a}', jsonb_build_object('op_id', '00000000-0000-4000-8000-000000015e09', 'entity', 'favorites_foods', ` +
        `'entity_id', ${ref(a)}, 'kind', 'delete', 'base_rev', 1, 'payload', '{"tap_at":"not a date"}'::jsonb)); ` +
        "perform set_config('test.bad','accepted',true); exception when invalid_datetime_format then " +
        "perform set_config('test.bad','refused',true); end $t$;",
      "select 'bad:' || current_setting('test.bad');", row("after_bad"),
      `select 'mark_after:' || status || ',' || rev from user_food_prefs where user_id = '${a}';`,
    ])).toEqual(["avoid:applied", "avoid_stale_base:conflict", "avoid_update:applied", "mark:avoid,2", "star:applied",
      "fed:02", "bad:refused", "after_bad:on,1,02", "mark_after:avoid,2"]);
  });

  it("lets only the later of two writers' taps stand", async () => {
    const user = "00000000-0000-4000-8000-000000015a03", own = "00000000-0000-4000-8000-000000015f03";
    const op = (n: number, kind: string, base: string, tap: string) =>
      `apply_sync_op('${user}', jsonb_build_object('op_id', '00000000-0000-4000-8000-000000015d0${n}', 'entity', 'favorites_foods', ` +
      `'entity_id', (select id::text from food_refs where user_food_id = '${own}'), 'kind', '${kind}', 'base_rev', ${base}, 'client_ts', now(), ` +
      `'payload', jsonb_build_object('tap_at', '${tap}', 'sort', 1)))`;
    const clean = `delete from auth.users where id = '${user}';`;
    runSql(`${clean} insert into auth.users (id,email) values ('${user}','tap-c@meal-companion.test'); ` +
      `insert into user_foods (id,user_id,name,kind,per_100g,rev) values ('${own}','${user}','Oats','custom','{}',1); ` +
      `select get_or_create_food_ref('${user}','user',null,'${own}'); select ${op(1, "create", "null::int", at(1))};`);
    try {
      // The first writer (the later tap) holds the row's lock while the second, older tap arrives on the same base.
      const newer = runSqlAsync(`begin; select ${op(2, "delete", "1", at(20))}; select pg_sleep(2); commit;`);
      // Send the older tap only once the first writer has applied and is sleeping inside its transaction.
      const holding = "select count(*) from pg_stat_activity where wait_event = 'PgSleep' and query like '%000000015d02%';";
      await expect.poll(() => runSql(holding), { timeout: 5_000, interval: 50 }).toBe("1");
      const older = JSON.parse(runSql(`select ${op(3, "delete", "1", at(10))};`)) as Record<string, unknown>;
      await newer;
      expect([older.status, older.stale_tap]).toEqual(["conflict", true]);
      expect(runSql(`select to_char(tapped_at at time zone 'UTC', 'MI') || ',' || rev from favorites_foods where user_id = '${user}';`)).toBe("20,2");
    } finally { runSql(clean); }
  });

  it("changes only its three parts: up, down, up restores the function byte for byte, and a rerun is a no-op", () => {
    const [up, down] = migPair(NAME);
    const column = "exists (select 1 from information_schema.columns where table_name = 'favorites_foods' and column_name = 'tapped_at')";
    expect(run([
      `select set_config('test.def', ${DEF}, true), set_config('test.upsert', ${UPSERT}, true);`, down,
      `select 'down_clean:' || (position('tap' in ${DEF}) = 0 and not ${column});`,
      `select set_config('test.before', ${DEF}, true);`, down, up,
      `select 'roundtrip:' || (${DEF} = current_setting('test.def') and ${column});`, up,
      `select 'rerun:' || (${DEF} = current_setting('test.def'));`, down,
      `select 'restored:' || (${DEF} = current_setting('test.before'));`, up,
      `select 'upsert_untouched:' || (${UPSERT} = current_setting('test.upsert'));`,
      `select 'acl:' || concat_ws(',', ${acl("anon")}, ${acl("authenticated")}, ${acl("service_role")});`,
    ])).toEqual(["down_clean:true", "roundtrip:true", "rerun:true", "restored:true", "upsert_untouched:true", "acl:f,t,t"]);
  });
});
