/**
 * Phase 20 1a migration (supabase/migrations/20270111090000_shopping_price_book.sql) on a real
 * Postgres. Needs SUPABASE_TEST_DB_URL (a local stack); skipped without it. Every case runs in one
 * transaction that is rolled back, so the stack is left as it was.
 *
 * - A repeat of a request id answers `existing`; the same id with another body is a conflict.
 * - A retry after a delete answers the deleted row (deleted_at set) and never brings it back.
 * - A signed-in session reads only its own quotes and overrides, and cannot write a quote.
 * - The two functions are service_role only.
 * - The down file removes every object.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";

const UP = readFileSync("supabase/migrations/20270111090000_shopping_price_book.sql", "utf8");
const DOWN = readFileSync("supabase/migrations/down/20270111090000_shopping_price_book.down.sql", "utf8");
const A = "a0000000-0000-4000-8000-0000000000a1";
const B = "a0000000-0000-4000-8000-0000000000b1";
const REQ = "c0000000-0000-4000-8000-0000000000c1";

const already = () => runSql("select to_regclass('public.user_price_quotes') is not null;") === "t";

/** One rolled-back transaction: the migration (unless the stack already has it) and accounts A, B. */
function seeded(...statements: string[]): string[] {
  const sql = [
    "begin;",
    already() ? "" : UP,
    `insert into auth.users (id, email) values ('${A}', 'p20-a@meal-companion.test'), ('${B}', 'p20-b@meal-companion.test');`,
    "create temp table r (v text) on commit drop;",
    "grant all on r to authenticated;",
    ...statements,
    "select 'R:' || v from r;",
    "rollback;",
  ].join("\n");
  return runSql(sql).split("\n").filter((line) => line.startsWith("R:")).map((line) => line.slice(2));
}

const record = (expr: string) => `insert into r select (${expr})::text;`;
const quote = (user: string, fingerprint: string, amount = 4.5) => `public.shopping_price_quote_record(
  '${user}', '${REQ}', '${fingerprint}', 'name:oats', 'Oats', null, null, 'package', ${amount}, 1, 'kg',
  1000, 'USD', now())`;
const asUser = (user: string, body: string) => `
  do $$ begin
    perform set_config('request.jwt.claims', '{"sub":"${user}","role":"authenticated"}', true);
    set local role authenticated;
    ${body}
    reset role;
  end $$;`;

describe.skipIf(!HAS_DB)("shopping price book migration (rolled back)", () => {
  it("records once per request id and refuses the same id with another body", () => {
    expect(seeded(
      record(`${quote(A, "f1")} ->> 'status'`),
      record(`${quote(A, "f1")} ->> 'status'`),
      record(`${quote(A, "f2", 9)} ->> 'status'`),
      record(`(select count(*) from public.user_price_quotes where user_id = '${A}')`),
    )).toEqual(["created", "existing", "idempotency_conflict", "1"]);
  });

  it("answers a retry after a delete with the deleted row and keeps it deleted (Sol W3)", () => {
    expect(seeded(
      `create temp table q on commit drop as select (${quote(A, "f1")} -> 'quote' ->> 'id')::uuid as id;`,
      record(`public.shopping_price_quote_delete('${A}', (select id from q)) ->> 'deleted_at' is not null`),
      record(`${quote(A, "f1")} ->> 'status'`),
      record(`${quote(A, "f1")} -> 'quote' ->> 'deleted_at' is not null`),
      record(`(select count(*) from public.user_price_quotes where user_id = '${A}' and deleted_at is null)`),
      // Another account cannot delete A's quote.
      record(`public.shopping_price_quote_delete('${B}', (select id from q)) is null`),
    )).toEqual(["true", "existing", "true", "0", "true"]);
  });

  it("lets a session read only its own rows and never write a quote", () => {
    expect(seeded(
      `select ${quote(A, "f1")};`,
      `insert into public.user_aisle_overrides (user_id, name_key, section) values ('${A}', 'tofu', 'protein');`,
      asUser(B, `
        insert into r select 'b-quotes:' || count(*) from public.user_price_quotes;
        insert into r select 'b-overrides:' || count(*) from public.user_aisle_overrides;
        begin
          insert into public.user_price_quotes (user_id, request_id, request_fingerprint, food_key, name,
            basis, amount, quantity, unit, grams_per_unit, currency, observed_at)
          values ('${B}', gen_random_uuid(), 'x', 'name:oats', 'Oats', 'package', 1, 1, 'kg', 1000, 'USD', now());
          insert into r values ('b-insert:allowed');
        exception when insufficient_privilege then insert into r values ('b-insert:refused');
        end;
        begin
          insert into public.user_aisle_overrides (user_id, name_key, section) values ('${A}', 'rice', 'grains');
          insert into r values ('b-override-for-a:allowed');
        exception when insufficient_privilege then insert into r values ('b-override-for-a:refused');
        end;`),
      asUser(A, `
        insert into r select 'a-quotes:' || count(*) from public.user_price_quotes;
        insert into r select 'a-overrides:' || count(*) from public.user_aisle_overrides;`),
    )).toEqual(["b-quotes:0", "b-overrides:0", "b-insert:refused", "b-override-for-a:refused",
      "a-quotes:1", "a-overrides:1"]);
  });

  it("runs the two functions for service_role only", () => {
    const can = (fn: string) => record(`has_function_privilege('authenticated', '${fn}', 'execute')
      or has_function_privilege('anon', '${fn}', 'execute')`);
    expect(seeded(
      can("public.shopping_price_quote_record(uuid, uuid, text, text, text, text, text, text, numeric, numeric, text, numeric, text, timestamptz)"),
      can("public.shopping_price_quote_delete(uuid, uuid)"),
    )).toEqual(["false", "false"]);
  });

  it("removes every object with the down file", () => {
    expect(seeded(
      DOWN,
      record(`to_regclass('public.user_price_quotes') is null and to_regclass('public.user_aisle_overrides') is null
        and to_regprocedure('public.shopping_price_quote_delete(uuid,uuid)') is null`),
    )).toEqual(["true"]);
  });
});
