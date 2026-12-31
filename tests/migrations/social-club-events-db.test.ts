/** 20270208090000: the events of a club and who goes, for the server only. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";
import { migPair } from "./_sql-read";

const UP = "20270208090000_social_club_events.sql", DOWN = `supabase/migrations/down/${UP.replace(".sql", ".down.sql")}`;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const PRELUDE = `create role anon; create role authenticated; create role service_role bypassrls;
create schema social; grant usage on schema social to service_role;
create table social.profiles (public_profile_id uuid primary key);
create table social.clubs (id uuid primary key, creator_profile_id uuid references social.profiles(public_profile_id) on delete cascade);
insert into social.profiles values ('${ID(1)}'), ('${ID(2)}'); insert into social.clubs values ('${ID(3)}', '${ID(1)}');`;

it("opens neither table to a client", () => {
  const [up, down] = migPair(UP);
  for (const t of ["club_events", "club_event_guests"]) {
    for (const s of [`create table if not exists social.${t}`, `alter table social.${t} enable row level security;`, `alter table social.${t} force row level security;`]) expect(up).toContain(s);
    expect(down).toContain(`drop table if exists social.${t};`);
  }
  expect(up).not.toMatch(/create\s+policy/i);
  expect(up).not.toMatch(/grant\s+[^;]*\bto\s+(?:public|anon|authenticated)\b/i);
  expect(up).toMatch(/set local lock_timeout = '3s'/);
});

describe.skipIf(!HAS_PG)("20270208090000 social_club_events (database)", () => {
  let pg: TempPg;
  beforeAll(() => { pg = startTempPg("club-events-pg-", { prelude: PRELUDE }); }, 60_000);
  afterAll(() => pg?.stop());

  it("runs twice, serves the server only, and goes with the person who planned it", () => {
    pg.mustApply(UP); pg.mustApply(UP);
    const plan = (id: number, title = "Run") => `insert into social.club_events (id, club_id, title, place, starts_at, time_zone, created_by)
      values ('${ID(id)}', '${ID(3)}', '${title}', 'North gate', now(), 'UTC', '${ID(2)}')`;
    expect(pg.sql(plan(4), { role: "service_role" }).ok).toBe(true);
    expect(pg.sql(plan(5, "x")).ok).toBe(false);
    pg.must(`insert into social.club_event_guests (event_id, profile_id) values ('${ID(4)}', '${ID(1)}')`);
    for (const role of ["anon", "authenticated"]) expect(pg.sql("select * from social.club_events", { role }).ok).toBe(false);
    pg.must(`delete from social.profiles where public_profile_id = '${ID(2)}'`);
    expect(pg.must("select (select count(*) from social.club_events) + (select count(*) from social.club_event_guests)")).toBe("0");
    pg.mustApply(DOWN); pg.mustApply(UP);
  });
});
