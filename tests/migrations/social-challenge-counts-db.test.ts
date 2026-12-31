/** 20270207090000: a goal for a challenge, and each member's own choice to show a count. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";
import { migPair } from "./_sql-read";

const UP = "20270207090000_social_challenge_counts.sql", DOWN = `supabase/migrations/down/${UP.replace(".sql", ".down.sql")}`;
const PRELUDE = `create schema social;
create table social.challenges (id int primary key);
create table social.challenge_participants (challenge_id int, profile_id int, primary key (challenge_id, profile_id));
insert into social.challenges values (1); insert into social.challenge_participants values (1, 1), (1, 2);`;

it("hides every count until its owner shows it", () => {
  const [up] = migPair(UP);
  expect(up).toMatch(/add column if not exists shares_count boolean not null default false/);
  expect(up).toMatch(/add column if not exists shares_key uuid not null default gen_random_uuid\(\)/);
  expect(up).toMatch(/add column if not exists target numeric;/);
  expect(up).toMatch(/set local lock_timeout = '3s'/);
  expect(up).not.toMatch(/\bgrant\b|\bpolicy\b/i);
});

describe.skipIf(!HAS_PG)("20270207090000 social_challenge_counts (database)", () => {
  let pg: TempPg;
  beforeAll(() => { pg = startTempPg("challenge-counts-pg-", { prelude: PRELUDE }); }, 60_000);
  afterAll(() => pg?.stop());

  it("keeps the rows, runs twice, holds the goal to its range and goes back", () => {
    pg.mustApply(UP); pg.mustApply(UP);
    expect(pg.must("select target is null from social.challenges")).toBe("t");
    expect(pg.must("select bool_or(shares_count) from social.challenge_participants")).toBe("f");
    // The key of one row is of no use for another.
    expect(pg.must("select count(distinct shares_key) from social.challenge_participants")).toBe("2");
    const goal = (n: string) => pg.sql(`update social.challenges set target = ${n}`).ok;
    expect(["10", "0.1", "10000", "null", "0", "-1", "10000.5"].map(goal)).toEqual([true, true, true, true, false, false, false]);
    pg.mustApply(DOWN);
    expect(pg.must("select count(*) from information_schema.columns where table_schema = 'social' and column_name in ('target', 'shares_count', 'shares_key')")).toBe("0");
    pg.mustApply(UP);
  });
});
