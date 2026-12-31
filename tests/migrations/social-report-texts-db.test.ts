/** 20270210090000: what a reported thing said, for the server only, and gone with the account of its author. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";
import { migPair } from "./_sql-read";

const UP = "20270210090000_social_report_texts.sql", DOWN = `supabase/migrations/down/${UP.replace(".sql", ".down.sql")}`;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const PRELUDE = `create role anon; create role authenticated; create role service_role bypassrls;
create schema social; grant usage on schema social to service_role;
create table social.profiles (public_profile_id uuid primary key);
create table social.moderation_reports (id uuid primary key, reporter_profile_id uuid references social.profiles(public_profile_id) on delete cascade);
insert into social.profiles values ('${ID(1)}'), ('${ID(2)}'), ('${ID(3)}');
insert into social.moderation_reports values ('${ID(4)}', '${ID(1)}'), ('${ID(5)}', '${ID(2)}');`;

it("opens the table to no client", () => {
  const [up, down] = migPair(UP);
  for (const s of ["create table if not exists social.report_texts", "alter table social.report_texts enable row level security;",
    "alter table social.report_texts force row level security;"]) expect(up).toContain(s);
  expect(down).toContain("drop table if exists social.report_texts;");
  expect(up).not.toMatch(/create\s+policy/i);
  expect(up).not.toMatch(/grant\s+[^;]*\bto\s+(?:public|anon|authenticated)\b/i);
  expect(up).toMatch(/set local lock_timeout = '3s'/);
});

describe.skipIf(!HAS_PG)("20270210090000 social_report_texts (database)", () => {
  let pg: TempPg;
  beforeAll(() => { pg = startTempPg("report-texts-pg-", { prelude: PRELUDE }); }, 60_000);
  afterAll(() => pg?.stop());

  it("runs twice, serves the server only, and forgets with the report and with the author", () => {
    pg.mustApply(UP); pg.mustApply(UP);
    const keep = (report: number, body = "'Buy my tea'") => pg.sql(`insert into social.report_texts (report_id, author_profile_id, target_id, body, created_at)
      values ('${ID(report)}', '${ID(3)}', '${ID(9)}', ${body}, now())`, { role: "service_role" }).ok;
    const count = () => pg.must("select count(*) from social.report_texts");
    expect([keep(4, "''"), keep(4, "repeat('x', 60001)"), keep(4), keep(4), keep(5)]).toEqual([false, false, true, false, true]);
    for (const role of ["anon", "authenticated"]) expect(pg.sql("select * from social.report_texts", { role }).ok).toBe(false);
    pg.must(`delete from social.profiles where public_profile_id = '${ID(1)}'`);
    expect(count()).toBe("1");
    pg.must(`delete from social.profiles where public_profile_id = '${ID(3)}'`);
    expect([count(), pg.must("select count(*) from social.moderation_reports")]).toEqual(["0", "1"]);
    pg.mustApply(DOWN); pg.mustApply(UP);
  });
});
