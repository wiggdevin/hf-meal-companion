/** 20270209090000: a routine post can hold a workout, and no other post can. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";
import { migPair } from "./_sql-read";

const UP = "20270209090000_social_post_workouts.sql", DOWN = `supabase/migrations/down/${UP.replace(".sql", ".down.sql")}`;
const PRELUDE = `create role anon; create role authenticated; create role service_role bypassrls;
create schema social; grant usage on schema social to service_role;
create table social.posts (id int primary key, kind text not null);
grant select, insert, update, delete on social.posts to service_role;
insert into social.posts values (1, 'routine'), (2, 'recipe');`;

it("adds one empty column and opens nothing", () => {
  const [up, down] = migPair(UP);
  expect(up).toContain("alter table social.posts add column if not exists workout jsonb;");
  expect(up).not.toMatch(/\bgrant\b[^;]*;/i);
  expect(up).toMatch(/set local lock_timeout = '3s'/);
  expect(down).toContain("alter table social.posts drop column if exists workout;");
});

describe.skipIf(!HAS_PG)("20270209090000 social_post_workouts (database)", () => {
  let pg: TempPg;
  beforeAll(() => { pg = startTempPg("post-workouts-pg-", { prelude: PRELUDE }); }, 60_000);
  afterAll(() => pg?.stop());

  it("runs twice, takes a workout on a routine post only, and goes back", () => {
    pg.mustApply(UP); pg.mustApply(UP);
    const put = (id: number, workout: string) => pg.sql(`update social.posts set workout = ${workout} where id = ${id}`, { role: "service_role" }).ok;
    expect(put(1, `'{"name":"Leg day","days":[]}'`)).toBe(true);
    expect(put(1, "'[]'")).toBe(false);
    expect(put(1, "jsonb_build_object('name', repeat('x', 40000))")).toBe(false);
    expect(put(2, `'{"name":"Leg day","days":[]}'`)).toBe(false);
    expect(put(2, "null")).toBe(true);
    pg.mustApply(DOWN);
    expect(pg.must("select count(*) from social.posts")).toBe("2");
    pg.mustApply(UP);
  });
});
