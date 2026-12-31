/** 20270220090000 on a throwaway Postgres: the record of which diet choice added a rule, and what an older writer does to it. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readRuleSources } from "@/lib/profile/choice-rules";
import { HAS_PG, startTempPg, type TempPg } from "./_pg-harness";
import { readMig } from "./_sql-read";

const UP = "20270220090000_diet_choice_rules.sql", DOWN = `supabase/migrations/down/${UP.replace(".sql", ".down.sql")}`;
const [A, B] = ["aaaaaaaa-0000-4000-8000-000000000001", "aaaaaaaa-0000-4000-8000-000000000002"];
const table = readMig("20260911000200_user_schema.sql").match(/create table constraint_profiles \([\s\S]*?\);/)![0];
const PRELUDE = `
do $$ begin create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
exception when duplicate_object then null; end $$;
create schema auth; create table auth.users (id uuid primary key, created_at timestamptz not null default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema public, auth to anon, authenticated, service_role;
${table}
alter table constraint_profiles add column updated_at timestamptz not null default now(), enable row level security;
create policy constraint_profiles_rw on constraint_profiles for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant all on constraint_profiles to authenticated, service_role;
insert into auth.users (id) values ('${A}'), ('${B}');
insert into constraint_profiles (user_id, avoid_allergens, banned_categories) values ('${A}', '{peanut}', '{}');`;

describe.skipIf(!HAS_PG)(`${UP} on Postgres`, () => {
  let pg: TempPg;
  const row = () => JSON.parse(pg.must(`select row_to_json(p) from public.constraint_profiles p where user_id = '${A}'`)) as
    { rev: number; avoid_allergens: string[]; choice_rules: unknown };
  const sources = () => { const { choice_rules, rev } = row(); return readRuleSources(choice_rules, rev); };
  const write = (rev: number, more: string) => `update public.constraint_profiles set rev = ${rev}${more} where user_id = '${A}'`;
  const record = (rev: number) => `, choice_rules = '{"rev": ${rev}, "by": {"egg": ["no_eggs"]}}'`;
  beforeAll(() => {
    pg = startTempPg("diet-choice-rules-", { prelude: PRELUDE,
      files: ["20261125090100_historical_rule_review.sql", "20261125090200_rule_review_write_guard.sql", "20261203090000_custom_food_rules.sql"] });
    pg.mustApply(UP);
  });
  afterAll(() => pg?.stop());

  it("leaves the rules that are there alone and says nothing about who added them", () => {
    expect(row()).toMatchObject({ rev: 1, avoid_allergens: ["peanut"], choice_rules: null });
    expect(sources()).toEqual({});
  });
  it("takes the record from the account itself, for its own row, as an object only", () => {
    pg.must(write(2, `, avoid_allergens = '{peanut,egg}'${record(2)}`), A);
    expect(sources()).toEqual({ egg: ["no_eggs"] });
    pg.must(write(9, record(9)), B); expect(row().rev, "another account").toBe(2);
    pg.must(`insert into public.constraint_profiles (user_id, choice_rules) values ('${B}', '{"rev": 1, "by": {}}')`, B);
    expect(pg.sql(write(3, `, choice_rules = '["egg"]'`), A)).toMatchObject({ ok: false, err: expect.stringContaining("choice_rules_shape") });
  });
  it("loses its say when a version that does not know it writes the lists", () => {
    pg.must(write(3, ", avoid_allergens = '{peanut}'"), A); pg.must(write(4, ", avoid_allergens = '{peanut,egg}'"), A);
    expect(row().choice_rules).not.toBeNull(); expect(sources()).toEqual({});
  });
  it("goes away and comes back without touching a rule", () => {
    pg.mustApply(DOWN); expect(row()).not.toHaveProperty("choice_rules"); expect(row().avoid_allergens).toEqual(["peanut", "egg"]);
    pg.mustApply(UP); expect(row()).toMatchObject({ rev: 4, avoid_allergens: ["peanut", "egg"], choice_rules: null });
  });
});
