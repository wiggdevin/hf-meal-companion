/** One list for several people (20270210093000) on a throwaway Postgres: a link works once, nobody is on two lists, and only the server may ask. */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";

const UP = "20270210093000_shopping_list_people.sql", DOWN = `supabase/migrations/down/${UP.replace(".sql", ".down.sql")}`;
const PRELUDE = `
do $$ begin create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
exception when duplicate_object then null; end $$;
create schema auth; create table auth.users (id uuid primary key);
grant usage on schema public, auth to anon, authenticated, service_role;
create table public.shopping_periods (id int); create table public.shopping_lines (id int); create table public.shopping_purchase_windows (id int); create table public.food_refs (id int);
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`;
const user = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`, hash = (code: string) => createHash("sha256").update(code).digest("hex");

describe.skipIf(!HAS_PG)("who shops from one list on Postgres", () => {
  let pg: TempPg;
  const server = (sql: string) => pg.must(sql, { role: "service_role" });
  const link = (who: number, code: string, most = 2) => server(`select public.shopping_list_link('${user(who)}', '${hash(code)}', ${most})`);
  const join = (who: number, code: string, most = 2) => server(`select public.shopping_list_join('${user(who)}', '${hash(code)}', ${most})`);
  const guests = (owner: number) => Number(server(`select count(*) from public.shopping_list_people where owner_id = '${user(owner)}'`));
  beforeAll(() => { pg = startTempPg("list-people-", { prelude: PRELUDE, files: [] }); pg.mustApply(UP); });
  afterAll(() => pg?.stop());
  beforeEach(() => pg.must("delete from auth.users; insert into auth.users select ('aaaaaaaa-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 6) n"));

  it("lets one person in with a link, once", () => {
    expect([link(1, "a"), join(2, "a"), guests(1)]).toEqual(["made", "joined", 1]);
    expect([join(3, "a"), join(3, "never made")]).toEqual(["unusable", "unusable"]);
    expect(pg.must("select count(*) from public.shopping_list_links")).toBe("0");
  });
  it("ends a link after seven days, and with the next one", () => {
    link(1, "a");
    expect(pg.must("select round(extract(epoch from expires_at - now()) / 86400) from public.shopping_list_links")).toBe("7");
    pg.must("update public.shopping_list_links set expires_at = now() - interval '1 second'"); expect(join(2, "a")).toBe("unusable");
    link(1, "b"); link(1, "c");
    expect([join(2, "b"), join(2, "c")]).toEqual(["unusable", "joined"]);
  });
  it("makes no chain of lists, and a wrong try leaves the link as it is", () => {
    link(1, "a"); expect(join(1, "a")).toBe("own");
    link(3, "b"); expect(join(4, "b")).toBe("joined");
    expect([join(4, "a"), join(3, "a"), link(4, "c")]).toEqual(["guest", "owner", "guest"]);
    expect(join(2, "a")).toBe("joined");
  });
  it("ends the open link of somebody who joins another list", () => {
    link(2, "mine"); link(1, "a"); join(2, "a");
    expect(join(3, "mine")).toBe("unusable");
  });
  it("stops at the most people", () => {
    link(1, "a"); join(2, "a"); link(1, "b"); expect(join(3, "b")).toBe("joined");
    expect(link(1, "c")).toBe("full");
    server(`delete from public.shopping_list_people where user_id = '${user(3)}'`); link(1, "d");
    expect([join(4, "d", 1), join(4, "d")]).toEqual(["full", "joined"]);
  });
  it("forgets a person with either account, and only that", () => {
    link(1, "a"); join(2, "a"); link(1, "b"); join(3, "b"); link(4, "c"); join(5, "c");
    pg.must(`delete from auth.users where id = '${user(2)}'`); expect(guests(1)).toBe(1);
    pg.must(`delete from auth.users where id = '${user(1)}'`); expect([guests(1), guests(4)]).toEqual([0, 1]);
  });
  it("answers no signed-in user, and lets the server change nobody's place", () => {
    link(1, "a"); join(2, "a");
    for (const role of ["anon", "authenticated"]) for (const sql of ["select * from public.shopping_list_people", "select * from public.shopping_list_links", `delete from public.shopping_list_people`,
      `insert into public.shopping_list_people (user_id, owner_id) values ('${user(3)}', '${user(1)}')`, `select public.shopping_list_link('${user(3)}', '${hash("x")}', 5)`,
      `select public.shopping_list_join('${user(3)}', '${hash("x")}', 5)`]) expect(() => pg.must(sql, { role }), `${role}: ${sql}`).toThrow(/permission denied/);
    expect(() => server(`update public.shopping_list_people set owner_id = '${user(3)}'`)).toThrow(/permission denied/);
  });
  it("gives the server what a guest needs on the older tables, also where no default does", () => {
    pg.must("revoke all on public.shopping_periods, public.shopping_lines, public.shopping_purchase_windows, public.food_refs from service_role"); pg.mustApply(UP);
    expect(pg.must(`select string_agg(table_name || ' ' || privilege_type, ', ' order by table_name, privilege_type) from information_schema.role_table_grants where grantee = 'service_role' and table_name in ('shopping_periods', 'shopping_lines', 'shopping_purchase_windows', 'food_refs')`))
      .toBe("food_refs SELECT, shopping_lines INSERT, shopping_lines SELECT, shopping_lines UPDATE, shopping_periods INSERT, shopping_periods SELECT, shopping_periods UPDATE, shopping_purchase_windows SELECT");
  });
  it("goes twice without harm, and its down file stops while somebody shares a list", () => {
    link(1, "a"); join(2, "a"); pg.mustApply(UP); expect(guests(1)).toBe(1);
    expect(() => pg.mustApply(DOWN)).toThrow(/cannot be rebuilt/); expect(guests(1)).toBe(1);
    server("delete from public.shopping_list_people"); pg.mustApply(DOWN); pg.mustApply(DOWN);
    expect(pg.must("select to_regclass('public.shopping_list_people') is null and to_regclass('public.shopping_list_links') is null")).toBe("t");
    pg.mustApply(UP);
  });
});
