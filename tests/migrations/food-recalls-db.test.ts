/**
 * Phase 20 2a migration (supabase/migrations/20270112090100_food_recalls.sql) on a real Postgres.
 * Needs SUPABASE_TEST_DB_URL (a local stack); skipped without it. One rolled-back transaction per case.
 *
 * - A signed-in session reads every report and writes none.
 * - A GTIN array holds only 14-digit codes.
 * - An array containment read finds a report by code.
 * - upsert_food_recalls: service role only, one transaction, and an older read never replaces a newer one.
 * - The down file removes the table.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";

const UP = readFileSync("supabase/migrations/20270112090100_food_recalls.sql", "utf8");
const DOWN = readFileSync("supabase/migrations/down/20270112090100_food_recalls.down.sql", "utf8");
const A = "a0000000-0000-4000-8000-0000000000a2";

const already = () => runSql("select to_regclass('public.food_recalls') is not null;") === "t";

function seeded(...statements: string[]): string[] {
  const sql = [
    "begin;",
    already() ? "" : UP,
    `insert into auth.users (id, email) values ('${A}', 'p20-recall-a@meal-companion.test');`,
    "create temp table r (v text) on commit drop;",
    "grant all on r to authenticated;",
    ...statements,
    "select 'R:' || v from r;",
    "rollback;",
  ].join("\n");
  return runSql(sql).split("\n").filter((line) => line.startsWith("R:")).map((line) => line.slice(2));
}
const asUser = (body: string) => `
  do $$ begin
    perform set_config('request.jwt.claims', '{"sub":"${A}","role":"authenticated"}', true);
    set local role authenticated;
    ${body}
    reset role;
  end $$;`;
const insert = (n: string, codes: string) => `insert into public.food_recalls (recall_number, gtin14) values ('${n}', ${codes});`;

describe.skipIf(!HAS_DB)("food recalls migration (rolled back)", () => {
  it("lets a session read every report and write none", () => {
    expect(seeded(
      insert("T-1-2026", "'{00036000291452}'"),
      asUser(`
        insert into r select 'read:' || count(*) from public.food_recalls where recall_number = 'T-1-2026';
        begin
          insert into public.food_recalls (recall_number) values ('T-2-2026');
          insert into r values ('insert:allowed');
        exception when insufficient_privilege then insert into r values ('insert:refused');
        end;
        begin
          update public.food_recalls set reason = 'x';
          insert into r values ('update:allowed');
        exception when insufficient_privilege then insert into r values ('update:refused');
        end;`),
    )).toEqual(["read:1", "insert:refused", "update:refused"]);
  });

  it("refuses a code that is not 14 digits", () => {
    const bad = (codes: string) => `do $$ begin
      insert into public.food_recalls (recall_number, gtin14) values ('T-9-2026', ${codes});
      insert into r values ('allowed');
    exception when check_violation then insert into r values ('refused'); end $$;`;
    // Each element is checked: one holding two codes, and a null element, are refused too.
    expect(seeded(bad("'{036000291452}'"), bad("'{00036000291452,abc}'"), bad("'{\"00036000291452,00694161259119\"}'"),
      bad("array['00036000291452', null]"), bad("'{}'")))
      .toEqual(["refused", "refused", "refused", "refused", "allowed"]);
  });

  it("finds a report by one of its codes", () => {
    expect(seeded(
      insert("T-3-2026", "'{00036000291452,00694161259119}'"),
      `insert into r select recall_number from public.food_recalls where gtin14 && array['00694161259119'];`,
    )).toEqual(["T-3-2026"]);
  });

  const row = (n: string, code: string, at: string) =>
    `{"recall_number":"${n}","gtin14":["${code}"],"reason":"r","fetched_at":"${at}"}`;
  const upsert = (rows: string) => `select public.upsert_food_recalls('[${rows}]'::jsonb);`;

  it("lets only the service role call the upsert function", () => {
    expect(seeded(
      asUser(`
        begin
          perform public.upsert_food_recalls('[]'::jsonb);
          insert into r values ('authenticated:allowed');
        exception when insufficient_privilege then insert into r values ('authenticated:refused');
        end;`),
    )).toEqual(["authenticated:refused"]);
  });

  it("replaces a row only with a read at least as recent, and keeps the full code_info", () => {
    const long = "x".repeat(30000);
    expect(seeded(
      upsert(row("T-5-2026", "00036000291452", "2026-10-02T00:00:00Z")),
      upsert(row("T-5-2026", "00694161259119", "2026-10-01T00:00:00Z")),
      `insert into r select gtin14[1] from public.food_recalls where recall_number = 'T-5-2026';`,
      upsert(row("T-5-2026", "00694161259119", "2026-10-03T00:00:00Z")),
      `insert into r select gtin14[1] from public.food_recalls where recall_number = 'T-5-2026';`,
      upsert(`{"recall_number":"T-6-2026","gtin14":[],"code_info":"${long}","fetched_at":"2026-10-03T00:00:00Z"}`),
      `insert into r select char_length(code_info)::text from public.food_recalls where recall_number = 'T-6-2026';`,
    )).toEqual(["00036000291452", "00694161259119", "30000"]);
  });

  it("writes none of a batch when a later row fails", () => {
    expect(seeded(`do $$ begin
        begin
          perform public.upsert_food_recalls('[${row("T-7-2026", "00036000291452", "2026-10-02T00:00:00Z")},`
          + `${row("T-8-2026", "bad", "2026-10-02T00:00:00Z")}]'::jsonb);
        exception when check_violation then insert into r values ('refused');
        end;
        insert into r select count(*)::text from public.food_recalls where recall_number in ('T-7-2026', 'T-8-2026');
      end $$;`)).toEqual(["refused", "0"]);
  });

  it("removes the table with the down file", () => {
    expect(seeded(DOWN, `insert into r select (to_regclass('public.food_recalls') is null)::text;`)).toEqual(["true"]);
  });
});
