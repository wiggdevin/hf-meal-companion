/**
 * Phase 20 2a migration (supabase/migrations/20270112090000_shopping_user_stores.sql) on a real
 * Postgres. Needs SUPABASE_TEST_DB_URL (a local stack); skipped without it. Every case runs in one
 * transaction that is rolled back, so the stack is left as it was.
 *
 * - An account holds at most 12 stores; another account is unaffected; `rev` rises on every update.
 * - Order arrays hold section ids only, and a store's location is both coordinates or neither.
 * - A signed-in session reads only its own stores and cannot write one.
 * - A line can name only its own account's store; removing a store sets the line's store to null.
 * - A save of a store already saved is no new store at the cap: it reaches the key (duplicate or
 *   ON CONFLICT DO NOTHING) instead of the cap error, so two saves of the same 12th store agree.
 * - Removing a store writes a tombstone; saving it again continues its rev and clears the tombstone;
 *   deleting the account leaves none behind; a session cannot read tombstones.
 * - A changed suggestion gets a strictly later stamp at microsecond precision, even inside one
 *   transaction (the same now()).
 * - The down file removes both tables, the column and the three functions.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";

const UP = readFileSync("supabase/migrations/20270112090000_shopping_user_stores.sql", "utf8");
const DOWN = readFileSync("supabase/migrations/down/20270112090000_shopping_user_stores.down.sql", "utf8");
const A = "a0000000-0000-4000-8000-0000000000a2";
const B = "a0000000-0000-4000-8000-0000000000b2";
const LINE = "c0000000-0000-4000-8000-0000000000c2";
const PERIOD = "d0000000-0000-4000-8000-0000000000d2";

const already = () => runSql("select to_regclass('public.user_stores') is not null;") === "t";

/** One rolled-back transaction: the migration (unless the stack already has it) and accounts A, B. */
function seeded(...statements: string[]): string[] {
  const sql = [
    "begin;",
    already() ? "" : UP,
    `insert into auth.users (id, email) values ('${A}', 'p20s-a@meal-companion.test'), ('${B}', 'p20s-b@meal-companion.test');`,
    "create temp table r (v text) on commit drop;",
    "grant all on r to authenticated;",
    ...statements,
    "select 'R:' || v from r;",
    "rollback;",
  ].join("\n");
  return runSql(sql).split("\n").filter((line) => line.startsWith("R:")).map((line) => line.slice(2));
}

const record = (expr: string) => `insert into r select (${expr})::text;`;
const store = (user: string, id: string) =>
  `insert into public.user_stores (user_id, place_id, name) values ('${user}', '${id}', 'Store ${id}');`;
const attempt = (label: string, sql: string, exception = "others") => `
  do $$ begin ${sql} insert into r values ('${label}:allowed');
  exception when ${exception} then insert into r values ('${label}:refused'); end $$;`;
const stores = (user: string, count: number) =>
  `insert into public.user_stores (user_id, place_id, name)
   select '${user}', 's' || g, 'Store ' || g from generate_series(1, ${count}) g;`;
const asUser = (user: string, body: string) => `
  do $$ begin
    perform set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true);
    set local role authenticated;
    ${body}
    reset role;
  end $$;`;
const list = `insert into public.shopping_periods
  (id, user_id, start_date, end_date, timezone, people, mode, effort, variety)
  values ('${PERIOD}', '${A}', '2026-10-19', '2026-10-25', 'UTC', 1, 'simple', 'none', 'balanced');`;
const line = (store: string) => `insert into public.shopping_lines
  (id, user_id, period_id, origin, name, category, purchase_conversion_status, store_place_id)
  values ('${LINE}', '${A}', '${PERIOD}', 'manual', 'Oats', 'manual', 'unknown', ${store});`;

describe.skipIf(!HAS_DB)("shopping saved stores migration (rolled back)", () => {
  it("caps an account at 12 stores and leaves another account alone", () => {
    expect(seeded(
      stores(A, 11),
      // Below the cap a repeat of a saved id is the primary key's refusal.
      attempt("a-dup", store(A, "s1"), "unique_violation"),
      store(A, "s12"),
      attempt("a13", store(A, "s13"), "raise_exception"),
      record(`(select count(*) from public.user_stores where user_id = '${A}')`),
      store(B, "s1"),
      record(`(select count(*) from public.user_stores where user_id = '${B}')`),
    )).toEqual(["a-dup:refused", "a13:refused", "12", "1"]);
  });

  it("lets a repeat of a saved store reach the key at the cap instead of the cap error", () => {
    expect(seeded(
      stores(A, 12),
      attempt("dup-at-cap", store(A, "s5"), "unique_violation"),
      attempt("conflict-at-cap", `insert into public.user_stores (user_id, place_id, name)
        values ('${A}', 's5', 'again') on conflict (user_id, place_id) do nothing;`),
      attempt("new-at-cap", store(A, "s13"), "raise_exception"),
      record(`(select count(*) from public.user_stores where user_id = '${A}')`),
    )).toEqual(["dup-at-cap:refused", "conflict-at-cap:allowed", "new-at-cap:refused", "12"]);
  });

  it("raises user_stores_cap as the message the route reads", () => {
    expect(seeded(
      stores(A, 12),
      `do $$ begin ${store(A, "s13")} exception when raise_exception then
         insert into r values (sqlerrm); end $$;`,
    )).toEqual(["user_stores_cap"]);
  });

  it("raises rev on every update and refuses an unknown section, an empty order and a half pin", () => {
    expect(seeded(
      store(A, "s1"),
      `update public.user_stores set aisle_order = array['frozen', 'produce'] where place_id = 's1';`,
      `update public.user_stores set name = 'Renamed' where place_id = 's1';`,
      record(`(select rev from public.user_stores where place_id = 's1')`),
      attempt("unknown", `update public.user_stores set aisle_order = array['deli'] where place_id = 's1';`, "check_violation"),
      attempt("empty", `update public.user_stores set aisle_order = array[]::text[] where place_id = 's1';`, "check_violation"),
      attempt("half-pin", `update public.user_stores set lat = 40 where place_id = 's1';`, "check_violation"),
      attempt("lone-time", `update public.user_stores set suggested_at = now() where place_id = 's1';`, "check_violation"),
    )).toEqual(["3", "unknown:refused", "empty:refused", "half-pin:refused", "lone-time:refused"]);
  });

  it("lets a session read only its own stores and never write one", () => {
    expect(seeded(
      store(A, "s1"), store(B, "s2"),
      asUser(A, `
        insert into r select 'a-sees:' || count(*) from public.user_stores;
        begin
          insert into public.user_stores (user_id, place_id, name) values ('${A}', 'own', 'Own');
          insert into r values ('a-insert:allowed');
        exception when insufficient_privilege then insert into r values ('a-insert:refused');
        end;
        begin
          update public.user_stores set name = 'x' where user_id = '${A}';
          insert into r values ('a-update:allowed');
        exception when insufficient_privilege then insert into r values ('a-update:refused');
        end;`),
      asUser(B, `insert into r select 'b-sees:' || count(*) from public.user_stores where user_id = '${A}';`),
    )).toEqual(["a-sees:1", "a-insert:refused", "a-update:refused", "b-sees:0"]);
  });

  it("lets a line name only its own account's saved store", () => {
    expect(seeded(
      store(A, "s1"), store(B, "s2"), list,
      attempt("unsaved", line("'nope'"), "foreign_key_violation"),
      attempt("others", line("'s2'"), "foreign_key_violation"),
      attempt("own", line("'s1'")),
      record(`(select store_place_id from public.shopping_lines where id = '${LINE}')`),
    )).toEqual(["unsaved:refused", "others:refused", "own:allowed", "s1"]);
  });

  it("sets a line's store to null when the store is removed, and keeps the line", () => {
    expect(seeded(
      store(A, "s1"), list, line("'s1'"),
      `delete from public.user_stores where user_id = '${A}' and place_id = 's1';`,
      record(`(select store_place_id is null from public.shopping_lines where id = '${LINE}')`),
      record(`(select count(*) from public.shopping_lines where id = '${LINE}')`),
    )).toEqual(["true", "1"]);
  });

  it("records a tombstone on removal, continues the rev on a re-save and clears it", () => {
    expect(seeded(
      store(A, "s1"),
      `update public.user_stores set name = 'two' where place_id = 's1';`,
      `update public.user_stores set name = 'three' where place_id = 's1';`,
      `delete from public.user_stores where user_id = '${A}' and place_id = 's1';`,
      record(`(select rev from public.user_store_tombstones where user_id = '${A}' and place_id = 's1')`),
      record(`(select count(*) from public.user_store_tombstones where user_id = '${B}')`),
      store(A, "s1"),
      record(`(select rev from public.user_stores where user_id = '${A}' and place_id = 's1')`),
      record(`(select count(*) from public.user_store_tombstones where user_id = '${A}')`),
      // A store that was never removed starts at 1, and a second removal keeps the higher number.
      store(A, "s2"),
      record(`(select rev from public.user_stores where user_id = '${A}' and place_id = 's2')`),
      `delete from public.user_stores where user_id = '${A}' and place_id = 's1';`,
      record(`(select rev from public.user_store_tombstones where user_id = '${A}' and place_id = 's1')`),
    )).toEqual(["3", "0", "4", "0", "1", "4"]);
  });

  it("leaves no tombstone when the account is deleted, and lets a session read none", () => {
    expect(seeded(
      store(A, "s1"), store(A, "s2"),
      `delete from public.user_stores where user_id = '${A}' and place_id = 's2';`,
      asUser(A, `
        begin
          perform 1 from public.user_store_tombstones;
          insert into r values ('read:allowed');
        exception when insufficient_privilege then insert into r values ('read:refused');
        end;`),
      `delete from auth.users where id = '${A}';`,
      record(`(select count(*) from public.user_stores where user_id = '${A}')`),
      record(`(select count(*) from public.user_store_tombstones where user_id = '${A}')`),
    )).toEqual(["read:refused", "0", "0"]);
  });

  it("test_reset_user clears the stores and leaves no tombstone behind", () => {
    expect(seeded(
      store(A, "s1"), store(A, "s2"),
      `select test_reset_user('${A}');`,
      record(`(select count(*) from public.user_stores where user_id = '${A}')`),
      record(`(select count(*) from public.user_store_tombstones where user_id = '${A}')`),
    )).toEqual(["0", "0"]);
  });

  it("stamps each changed suggestion later than the last, from the clock and not now(), in one transaction", () => {
    expect(seeded(
      store(A, "s1"),
      `do $$ declare first_at timestamptz; second_at timestamptz; begin
         update public.user_stores set suggested_order = array['produce'], suggested_at = now()
           where place_id = 's1' returning suggested_at into first_at;
         update public.user_stores set suggested_order = array['frozen'], suggested_at = now()
           where place_id = 's1' returning suggested_at into second_at;
         insert into r values ('later:' || (second_at > first_at)::text);
         insert into r values ('clock:' || (first_at <> now())::text);
         -- A rename keeps the stamp; clearing the suggestion clears it.
         update public.user_stores set name = 'renamed' where place_id = 's1';
         insert into r select 'kept:' || (suggested_at = second_at)::text from public.user_stores where place_id = 's1';
         update public.user_stores set suggested_order = null, suggested_at = null where place_id = 's1';
         insert into r select 'cleared:' || (suggested_at is null)::text from public.user_stores where place_id = 's1';
       end $$;`,
    )).toEqual(["later:true", "clock:true", "kept:true", "cleared:true"]);
  });

  it("removes every object with the down file", () => {
    expect(seeded(
      DOWN,
      record(`to_regclass('public.user_stores') is null
        and to_regprocedure('public.user_stores_cap()') is null
        and to_regprocedure('public.user_stores_touch()') is null
        and to_regprocedure('public.user_stores_tombstone()') is null
        and to_regclass('public.user_store_tombstones') is null`),
      record(`(select count(*) from information_schema.columns where table_schema = 'public'
        and table_name = 'shopping_lines' and column_name = 'store_place_id')`),
    )).toEqual(["true", "0"]);
  });
});
