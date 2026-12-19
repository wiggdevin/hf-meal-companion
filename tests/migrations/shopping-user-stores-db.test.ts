// Phase 20 2a (20270112090000): user_stores cap, checks, RLS, FK, tombstones, microsecond stamps, down.
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { asUser, attempt, cnt, ins, migPair, rec, seededR, tryPriv } from "./_mig-b-helpers";

const [UP, DOWN] = migPair("20270112090000_shopping_user_stores.sql");
const [A, B] = ["a0000000-0000-4000-8000-0000000000a2", "a0000000-0000-4000-8000-0000000000b2"];
const [LINE, PERIOD] = ["c0000000-0000-4000-8000-0000000000c2", "d0000000-0000-4000-8000-0000000000d2"];
const [US, UST, SL] = ["public.user_stores", "public.user_store_tombstones", "public.shopping_lines"];
const has = () => runSql(`select to_regclass('${US}') is not null;`) === "t";
const seeded = (...stmts: string[]) => seededR({ mig: UP, has, grantR: true,
  users: [[A, "p20s-a@meal-companion.test"], [B, "p20s-b@meal-companion.test"]] }, stmts);
const st = (u: string, id: string) => ins(US, "user_id, place_id, name", `'${u}', '${id}', 'Store ${id}'`);
const sts = (u: string, n: number) =>
  `insert into ${US} (user_id, place_id, name) select '${u}', 's' || g, 'Store ' || g from generate_series(1, ${n}) g;`;
const del = (id: string) => `delete from ${US} where user_id = '${A}' and place_id = '${id}';`;
const revOf = (t: string, id: string) => rec(`(select rev from ${t} where user_id = '${A}' and place_id = '${id}')`);
const nUser = (t: string, u: string) => rec(cnt(t, `user_id = '${u}'`));
const chk = (l: string, set: string) => attempt(l, `update ${US} set ${set} where place_id = 's1';`, "check_violation");
const list = ins("public.shopping_periods", "id, user_id, start_date, end_date, timezone, people, mode, effort, variety",
  `'${PERIOD}', '${A}', '2026-10-19', '2026-10-25', 'UTC', 1, 'simple', 'none', 'balanced'`);
const line = (s: string) => ins(SL, "id, user_id, period_id, origin, name, category, purchase_conversion_status, store_place_id",
  `'${LINE}', '${A}', '${PERIOD}', 'manual', 'Oats', 'manual', 'unknown', ${s}`);
const dupAtCap = `insert into ${US} (user_id, place_id, name) values ('${A}', 's5', 'again') on conflict (user_id, place_id) do nothing;`;
const stampDo = `do $$ declare first_at timestamptz; second_at timestamptz; begin
  update ${US} set suggested_order = array['produce'], suggested_at = now() where place_id = 's1' returning suggested_at into first_at;
  update ${US} set suggested_order = array['frozen'], suggested_at = now() where place_id = 's1' returning suggested_at into second_at;
  insert into r values ('later:' || (second_at > first_at)::text), ('clock:' || (first_at <> now())::text);
  update ${US} set name = 'renamed' where place_id = 's1';
  insert into r select 'kept:' || (suggested_at = second_at)::text from ${US} where place_id = 's1';
  update ${US} set suggested_order = null, suggested_at = null where place_id = 's1';
  insert into r select 'cleared:' || (suggested_at is null)::text from ${US} where place_id = 's1'; end $$;`;

describe.skipIf(!HAS_DB)("shopping saved stores migration (rolled back)", () => {
  it.each([
    ["caps an account at 12 stores and leaves another account alone",
      [sts(A, 11), attempt("a-dup", st(A, "s1"), "unique_violation"), st(A, "s12"),
        attempt("a13", st(A, "s13"), "raise_exception"), nUser(US, A), st(B, "s1"), nUser(US, B)],
      ["a-dup:refused", "a13:refused", "12", "1"]],
    ["lets a repeat of a saved store reach the key at the cap instead of the cap error",
      [sts(A, 12), attempt("dup-at-cap", st(A, "s5"), "unique_violation"), attempt("conflict-at-cap", dupAtCap),
        attempt("new-at-cap", st(A, "s13"), "raise_exception"), nUser(US, A)],
      ["dup-at-cap:refused", "conflict-at-cap:allowed", "new-at-cap:refused", "12"]],
    ["raises user_stores_cap as the message the route reads",
      [sts(A, 12), `do $$ begin ${st(A, "s13")} exception when raise_exception then insert into r values (sqlerrm); end $$;`],
      ["user_stores_cap"]],
    ["raises rev on every update and refuses an unknown section, an empty order and a half pin",
      [st(A, "s1"), `update ${US} set aisle_order = array['frozen', 'produce'] where place_id = 's1';`,
        `update ${US} set name = 'Renamed' where place_id = 's1';`, rec(`(select rev from ${US} where place_id = 's1')`),
        chk("unknown", "aisle_order = array['deli']"), chk("empty", "aisle_order = array[]::text[]"),
        chk("half-pin", "lat = 40"), chk("lone-time", "suggested_at = now()")],
      ["3", "unknown:refused", "empty:refused", "half-pin:refused", "lone-time:refused"]],
    ["lets a session read only its own stores and never write one",
      [st(A, "s1"), st(B, "s2"), asUser(A, `insert into r select 'a-sees:' || count(*) from ${US};
        ${tryPriv("a-insert", st(A, "own"))} ${tryPriv("a-update", `update ${US} set name = 'x' where user_id = '${A}';`)}`),
        asUser(B, `insert into r select 'b-sees:' || count(*) from ${US} where user_id = '${A}';`)],
      ["a-sees:1", "a-insert:refused", "a-update:refused", "b-sees:0"]],
    ["lets a line name only its own account's saved store",
      [st(A, "s1"), st(B, "s2"), list, attempt("unsaved", line("'nope'"), "foreign_key_violation"),
        attempt("others", line("'s2'"), "foreign_key_violation"), attempt("own", line("'s1'")),
        rec(`(select store_place_id from ${SL} where id = '${LINE}')`)],
      ["unsaved:refused", "others:refused", "own:allowed", "s1"]],
    ["sets a line's store to null when the store is removed, and keeps the line",
      [st(A, "s1"), list, line("'s1'"), del("s1"), rec(`(select store_place_id is null from ${SL} where id = '${LINE}')`),
        rec(cnt(SL, `id = '${LINE}'`))], ["true", "1"]],
    ["records a tombstone on removal, continues the rev on a re-save and clears it",
      [st(A, "s1"), `update ${US} set name = 'two' where place_id = 's1';`, `update ${US} set name = 'three' where place_id = 's1';`,
        del("s1"), revOf(UST, "s1"), nUser(UST, B), st(A, "s1"), revOf(US, "s1"), nUser(UST, A),
        st(A, "s2"), revOf(US, "s2"), del("s1"), revOf(UST, "s1")], ["3", "0", "4", "0", "1", "4"]],
    ["leaves no tombstone when the account is deleted, and lets a session read none",
      [st(A, "s1"), st(A, "s2"), del("s2"), asUser(A, tryPriv("read", `perform 1 from ${UST};`)),
        `delete from auth.users where id = '${A}';`, nUser(US, A), nUser(UST, A)], ["read:refused", "0", "0"]],
    ["test_reset_user clears the stores and leaves no tombstone behind",
      [st(A, "s1"), st(A, "s2"), `select test_reset_user('${A}');`, nUser(US, A), nUser(UST, A)], ["0", "0"]],
    ["stamps each changed suggestion later than the last, from the clock and not now(), in one transaction",
      [st(A, "s1"), stampDo], ["later:true", "clock:true", "kept:true", "cleared:true"]],
    ["removes every object with the down file",
      [DOWN, rec(`to_regclass('${US}') is null and to_regprocedure('public.user_stores_cap()') is null ` +
        `and to_regprocedure('public.user_stores_touch()') is null and to_regprocedure('public.user_stores_tombstone()') is null ` +
        `and to_regclass('${UST}') is null`), rec(cnt("information_schema.columns",
        "table_schema = 'public' and table_name = 'shopping_lines' and column_name = 'store_place_id'"))], ["true", "0"]],
  ])("%s", (_n, stmts, want) => expect(seeded(...stmts)).toEqual(want));
});
