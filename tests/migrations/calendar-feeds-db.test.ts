import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { migPair, sqlCode } from "./_sql-read";

const [UP, DOWN] = migPair("20270225090000_calendar_feeds.sql");

describe("calendar_feeds migration", () => {
  it("adds one table that only the server reaches, and that holds a hash and no address", () => {
    const up = sqlCode(UP);
    for (const sql of ["set local lock_timeout = '3s';", "set local statement_timeout = '30s';", "user_id uuid primary key references auth.users(id) on delete cascade",
      "token_hash bytea not null unique check (octet_length(token_hash) = 32)", "show_names boolean not null default false",
      "alter table public.calendar_feeds enable row level security;", "revoke all on table public.calendar_feeds from public, anon, authenticated;"]) expect(up).toContain(sql);
    expect(up).not.toContain("create policy"); expect(up.match(/public\.(?!calendar_feeds\b)\w+/g)).toBeNull();
  });
  it.skipIf(!HAS_DB)("runs twice, goes away and comes again, and an address ends with its account (rolled back)", () => {
    const there = (label: string) => `select '${label}:' || (to_regclass('public.calendar_feeds') is not null);`;
    const user = "00000000-0000-4000-8000-00000000fe3d", feeds = `(select count(*) from public.calendar_feeds where user_id = '${user}')`;
    const out = runSql(["begin;", UP, UP, there("twice"), DOWN, there("down"), UP, there("again"),
      `insert into auth.users (id, email) values ('${user}', 'calendar-feed@example.test');`,
      `insert into public.calendar_feeds (user_id, token_hash) values ('${user}', decode(repeat('ab', 32), 'hex'));`, `select 'kept:' || (${feeds} = 1);`,
      `delete from auth.users where id = '${user}';`, `select 'cascade:' || (${feeds} = 0);`,
      "select 'closed:' || not (has_table_privilege('authenticated', 'public.calendar_feeds', 'select') or has_table_privilege('anon', 'public.calendar_feeds', 'select'));", "rollback;"].join("\n"));
    expect(out.split("\n").filter((l) => /^\w+:(true|false)$/.test(l))).toEqual(["twice:true", "down:false", "again:true", "kept:true", "cascade:true", "closed:true"]);
  });
});
