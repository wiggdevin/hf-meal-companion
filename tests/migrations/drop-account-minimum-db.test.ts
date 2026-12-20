/** W008: 20261231150000 / 150001 drop `account_minimum` from target_profiles.kcal_min_source. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { KCAL_MIN_SOURCES } from "@/lib/types";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";
import { migPair } from "./_sql-read";

const [N1, N2] = ["20261231150000_drop_account_minimum.sql", "20261231150001_drop_account_minimum_validate.sql"];
const [D1, D2] = [N1, N2].map((n) => `supabase/migrations/down/${n.replace(".sql", ".down.sql")}`);
const [[UP1, DOWN1], [UP2]] = [migPair(N1), migPair(N2)];
const PRELUDE = `create table public.target_profiles (id serial primary key);
alter table public.target_profiles add column kcal_min_source text not null default 'legacy_default'
  constraint target_profiles_kcal_min_source_check
  check (kcal_min_source in ('macro_minimum', 'account_minimum', 'legacy_default'));`;

describe("account_minimum is gone (W008)", () => {
  it("matches KCAL_MIN_SOURCES and uses guarded NOT VALID -> validate rollout", () => {
    expect([...KCAL_MIN_SOURCES]).toEqual(["macro_minimum", "legacy_default"]);
    expect(UP1).toMatch(/set local lock_timeout = '3s'/);
    expect(UP1).toMatch(/raise exception '20261231150000_drop_account_minimum/);
    expect(UP1).toMatch(/check \(kcal_min_source in \('macro_minimum', 'legacy_default'\)\) not valid;/);
    expect(UP2).toMatch(/validate constraint target_profiles_kcal_min_source_check/);
    expect(DOWN1).toMatch(/'macro_minimum', 'account_minimum', 'legacy_default'/);
  });
});

describe.skipIf(!HAS_PG)("20261231150000 / 150001 drop account_minimum (database)", () => {
  let pg: TempPg;
  const ins = (s: string) => pg.sql(`insert into public.target_profiles (kcal_min_source) values ('${s}')`);
  beforeAll(() => { pg = startTempPg("account-min-pg-", { prelude: PRELUDE }); }, 60_000);
  afterAll(() => pg?.stop());

  it("refuses step 1 with account_minimum rows, enforces two values after, round-trips downs", () => {
    expect(ins("account_minimum").ok).toBe(true);
    const refused = pg.applyFile(N1);
    expect(refused.ok).toBe(false);
    expect(refused.err).toMatch(/holds account_minimum rows/);
    expect(ins("account_minimum").ok).toBe(true);
    pg.must("delete from public.target_profiles");
    pg.must("insert into public.target_profiles (kcal_min_source) values ('macro_minimum'), ('legacy_default')");
    pg.mustApply(N1);
    pg.mustApply(N2);
    expect(pg.must("select convalidated from pg_constraint where conname = 'target_profiles_kcal_min_source_check'"))
      .toBe("t");
    const bad = ins("account_minimum");
    expect(bad.ok).toBe(false);
    expect(bad.err).toMatch(/target_profiles_kcal_min_source_check/);
    expect([ins("macro_minimum").ok, ins("legacy_default").ok]).toEqual([true, true]);
    pg.mustApply(D2);
    pg.mustApply(D1);
    expect(ins("account_minimum").ok).toBe(true);
    pg.must("delete from public.target_profiles where kcal_min_source = 'account_minimum'");
    pg.mustApply(N1);
    pg.mustApply(N2);
    expect(ins("account_minimum").ok).toBe(false);
  });
});
