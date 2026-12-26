import { describe, expect, it } from "vitest";
import { HAS_DB, runSql } from "../helpers/supabase";
import { migPair, sqlCode } from "./_sql-read";

const [UP, DOWN] = migPair("20270131090000_calendar_connections.sql");

describe("calendar_connections migration", () => {
  it("adds one table that only the server reaches, and lets the state of this connection in", () => {
    const up = sqlCode(UP);
    for (const sql of ["set local lock_timeout = '3s';", "set local statement_timeout = '30s';", "user_id uuid primary key references auth.users(id) on delete cascade",
      "alter table public.calendar_connections enable row level security;", "revoke all on table public.calendar_connections from public, anon, authenticated;",
      "check (provider in ('oura', 'google_calendar'))"]) expect(up).toContain(sql);
    expect(up).not.toContain("create policy"); expect(up.match(/public\.(?!calendar_connections\b|oauth_states\b)\w+/g)).toBeNull();
  });
  it.skipIf(!HAS_DB)("runs twice, goes away with its states, and comes again (rolled back)", () => {
    const there = (label: string) => `select '${label}:' || (to_regclass('public.calendar_connections') is not null) || ':' || (select pg_get_constraintdef(oid) like '%google_calendar%' from pg_constraint where conname = 'oauth_states_provider_check');`;
    const state = "insert into public.oauth_states (state_hash, provider, user_id, expires_at) select decode(md5(random()::text), 'hex'), 'google_calendar', id, now() from auth.users limit 1;";
    const out = runSql(["begin;", UP, UP, there("twice"), state, DOWN, there("down"), UP, there("again"), "rollback;"].join("\n"));
    expect(out.split("\n").filter((l) => /^\w+:(true|false):(true|false)$/.test(l))).toEqual(["twice:true:true", "down:false:false", "again:true:true"]);
  });
});
