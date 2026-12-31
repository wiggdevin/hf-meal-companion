/** 20270211090000: a report can be about an event or a challenge, and an event can be taken down. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";
import { migPair } from "./_sql-read";

const UP = "20270211090000_social_report_club_plans.sql", DOWN = `supabase/migrations/down/${UP.replace(".sql", ".down.sql")}`;
const PRELUDE = `create role anon; create role authenticated; create role service_role bypassrls;
create schema social; grant usage on schema social to service_role;
create table social.club_events (id int primary key, cancelled_at timestamptz);
create table social.club_event_guests (event_id int, profile_id int);
create table social.moderation_reports (id int primary key, target_kind text not null check (target_kind in ('post', 'comment', 'message', 'club', 'profile')));
insert into social.club_events values (1, null), (2, null); insert into social.club_event_guests values (1, 7), (2, 7); insert into social.moderation_reports values (1, 'post'), (2, 'club');`;

it("replaces the check by the name that the database gave it, and waits for no lock", () => {
  const [up, down] = migPair(UP);
  for (const sql of [up, down]) {
    expect(sql).toMatch(/set local lock_timeout = '3s'/);
    expect(sql).toContain("drop constraint if exists moderation_reports_target_kind_check");
  }
  expect(up).not.toMatch(/\bgrant\b|create\s+policy/i);
});

describe.skipIf(!HAS_PG)("20270211090000 social_report_club_plans (database)", () => {
  let pg: TempPg;
  beforeAll(() => { pg = startTempPg("report-plans-pg-", { prelude: PRELUDE }); }, 60_000);
  afterAll(() => pg?.stop());

  it("runs twice, takes the two new kinds, and leaves no event up that was taken down", () => {
    const add = (id: number, kind: string) => pg.sql(`insert into social.moderation_reports values (${id}, '${kind}')`).ok;
    expect(add(3, "event")).toBe(false);
    pg.mustApply(UP); pg.mustApply(UP);
    expect([add(3, "event"), add(4, "challenge"), add(5, "planet")]).toEqual([true, true, false]);
    expect(pg.must("select string_agg(is_active::text, ',') from social.club_events")).toBe("true,true");
    pg.must("update social.club_events set is_active = false where id = 1");
    pg.mustApply(DOWN);
    expect(pg.must("select string_agg(target_kind, ',' order by id) from social.moderation_reports")).toBe("post,club");
    expect(pg.must("select id from social.club_events where cancelled_at is not null")).toBe("1");
    expect(pg.must("select event_id from social.club_event_guests")).toBe("2");
    expect(add(3, "event")).toBe(false);
    pg.mustApply(UP);
  });
});
