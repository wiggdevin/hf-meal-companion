// UI makeover W7 (20270107090200 / 20270107090300): shopping_periods.title check, validate, and down.
import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { attempt, cnt, ins, migPair, rec, seededR } from "./_mig-b-helpers";

const [UP, DOWN] = migPair("20270107090200_shopping_period_titles.sql");
const [VALIDATE, VALIDATE_DOWN] = migPair("20270107090300_shopping_period_titles_validate.sql");
const A = "a0000000-0000-4000-8000-0000000007a1";
const titleWhere = "table_schema = 'public' and table_name = 'shopping_periods' and column_name = 'title'";
const has = () => runSql(`select ${cnt("information_schema.columns", titleWhere)}`) !== "0";
const seeded = (...stmts: string[]) => seededR({ mig: UP, has, users: [[A, "w7-titles-a@meal-companion.test"]] }, stmts);
const spIns = (title: string) => ins("public.shopping_periods",
  "user_id, start_date, end_date, timezone, people, mode, effort, variety, title",
  `'${A}', '2026-10-19', '2026-10-25', 'UTC', 1, 'simple', 'none', 'balanced', ${title}`);
const tryT = (l: string, t: string) => attempt(l, spIns(t), "check_violation");
const titleCols = cnt("information_schema.columns", titleWhere);
const titleChk = cnt("pg_constraint", "conname = 'shopping_periods_title_check' and conrelid = 'public.shopping_periods'::regclass");
describe.skipIf(!HAS_DB)("shopping period titles migration (rolled back)", () => {
  it.each([
    ["adds a nullable title column", [
      rec(`(select is_nullable || ':' || data_type from information_schema.columns where ${titleWhere})`),
      spIns("default"), rec(cnt("public.shopping_periods", `user_id = '${A}' and title is null`))], ["YES:text", "1"]],
    ["accepts null and a trimmed 1-60 character title; refuses blank, padded and 61 characters",
      [tryT("null", "null"), tryT("one", "'x'"), tryT("sixty", "repeat('a', 60)"), tryT("words", "'Weekly shop'"),
        tryT("empty", "''"), tryT("blank", "'   '"), tryT("padded", "' x '"), tryT("leading", "' Weekly'"),
        tryT("sixty-one", "repeat('a', 61)")],
      ["null:allowed", "one:allowed", "sixty:allowed", "words:allowed", "empty:refused",
        "blank:refused", "padded:refused", "leading:refused", "sixty-one:refused"]],
    ["the validate file validates the check", [spIns("'Kept'"), VALIDATE,
      rec("(select convalidated from pg_constraint where conname = 'shopping_periods_title_check')"),
      tryT("after", "' padded '")], ["true", "after:refused"]],
    ["the down file removes the column and its check when no list has a title",
      [VALIDATE, spIns("null"), VALIDATE_DOWN, DOWN, rec(titleCols), rec(titleChk),
        rec(cnt("public.shopping_periods", `user_id = '${A}'`))], ["0", "0", "1"]],
    ["the down file drops titles when app.allow_down_data_loss = on",
      [spIns("'Weekly shop'"), "select set_config('app.allow_down_data_loss', 'on', true);", DOWN,
        rec(titleCols), rec(titleChk)], ["0", "0"]],
  ])("%s", (_n, stmts, want) => expect(seeded(...stmts)).toEqual(want));
  it("the down file refuses while a list has a title", () =>
    expect(() => seeded(spIns("'Weekly shop'"), DOWN)).toThrow(/lists have titles; set app\.allow_down_data_loss = on/));
});
