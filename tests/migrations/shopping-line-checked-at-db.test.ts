/** The time of a tick (20270209093000) on a throwaway Postgres: only a tick sets it, and nothing else moves it. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";

const UP = "20270209093000_shopping_line_checked_at.sql", DOWN = `supabase/migrations/down/${UP.replace(".sql", ".down.sql")}`;
const PRELUDE = `
do $$ begin create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
exception when duplicate_object then null; end $$;
create table public.shopping_lines (id int primary key, checked boolean not null default false, note text, deleted_at timestamptz, updated_at timestamptz not null default now());
grant all on public.shopping_lines to authenticated, service_role;
insert into public.shopping_lines values (1, true, null, null, '2026-12-01T10:00:00Z'), (2, false, null, null, '2026-12-01T10:00:00Z');`;

describe.skipIf(!HAS_PG)("the time of a tick on Postgres", () => {
  let pg: TempPg;
  const at = (id: number) => pg.must(`select coalesce(to_char(checked_at at time zone 'utc', 'YYYY-MM-DD'), 'none') from public.shopping_lines where id = ${id}`);
  const today = () => pg.must("select to_char(now() at time zone 'utc', 'YYYY-MM-DD')");
  const as = (sql: string) => pg.must(sql, { role: "authenticated" });
  beforeAll(() => { pg = startTempPg("checked-at-", { prelude: PRELUDE, files: [] }); pg.mustApply(UP); });
  afterAll(() => pg?.stop());
  beforeEach(() => pg.must("delete from public.shopping_lines where id > 2"));

  it("leaves the lines from before empty, and keeps the time of their last change when they change again", () => {
    expect([at(1), at(2)]).toEqual(["none", "none"]);
    as("update public.shopping_lines set note = 'red', updated_at = now() where id = 1");
    expect(at(1)).toBe("2026-12-01");
  });
  it("starts with a tick, and ends with it", () => {
    as("insert into public.shopping_lines (id) values (3)"); expect(at(3)).toBe("none");
    as("update public.shopping_lines set checked = true where id = 3"); expect(at(3)).toBe(today());
    as("update public.shopping_lines set checked = false where id = 3"); expect(at(3)).toBe("none");
    as("insert into public.shopping_lines (id, checked) values (4, true)"); expect(at(4)).toBe(today());
  });
  it("does not move when the line changes or leaves the list, and takes no time from a writer", () => {
    as("insert into public.shopping_lines (id, checked, checked_at) values (5, true, '2020-01-01')"); expect(at(5)).toBe(today());
    pg.must("alter table public.shopping_lines disable trigger all; update public.shopping_lines set checked_at = '2026-12-02T10:00:00Z' where id = 5; alter table public.shopping_lines enable trigger all");
    as("update public.shopping_lines set note = 'x', deleted_at = now(), updated_at = now(), checked_at = now() where id = 5");
    expect(at(5)).toBe("2026-12-02");
  });
  it("goes twice without harm, and its down file takes only the times", () => {
    pg.mustApply(UP);
    pg.mustApply(DOWN);
    expect(pg.must("select count(*) from public.shopping_lines where checked")).not.toBe("0");
    expect(pg.must("select count(*) from information_schema.columns where table_name = 'shopping_lines' and column_name = 'checked_at'")).toBe("0");
    as("update public.shopping_lines set checked = true where id = 2");
    pg.mustApply(UP);
  });
});
