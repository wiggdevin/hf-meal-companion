import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = (f: string) => readFileSync(`supabase/migrations/${f}`, "utf8");
const P6_UP = sql("20261006090100_phase6_expenditure.sql"), P6_DOWN = sql("down/20261006090100_phase6_expenditure.down.sql");
const AC_UP = sql("20261024093200_expenditure_activity_context.sql");
const AC_DOWN = sql("down/20261024093200_expenditure_activity_context.down.sql");

describe("expenditure migrations", () => {
  it.each([
    ["phase6 policies", P6_UP, ["drop policy expenditure_estimates_rw on expenditure_estimates",
      "drop policy target_proposals_rw on target_proposals",
      "create policy expenditure_estimates_ro on expenditure_estimates for select to authenticated",
      "create policy target_proposals_ro on target_proposals for select to authenticated",
      "create policy target_proposals_decide on target_proposals for update to authenticated"]],
    ["phase6 revokes/update grant", P6_UP, [
      "revoke insert, update, delete on table expenditure_estimates from authenticated",
      "revoke insert, delete, update on table target_proposals from authenticated",
      "grant update (status, decided_at, decided_by) on table target_proposals to authenticated",
      "using (user_id = (select auth.uid()) and status = 'pending')",
      "with check (user_id = (select auth.uid()) and status = 'rejected'", "and decided_by = (select auth.uid())"]],
    ["phase6 RPCs/columns/indexes", P6_UP, [
      "grant execute on function approve_target_proposal(uuid, uuid) to authenticated, service_role",
      "revoke execute on function upsert_expenditure_estimate(uuid, jsonb) from public, anon, authenticated",
      "grant execute on function upsert_expenditure_estimate(uuid, jsonb) to service_role",
      "alter table target_proposals add column week_start date",
      "add column qualified_days integer", "add column weigh_in_count integer",
      "create unique index target_proposals_one_per_week on target_proposals (user_id, week_start)",
      "create index expenditure_estimates_recent on expenditure_estimates (user_id, local_date desc)"]],
    ["phase6 down", P6_DOWN, ["drop function if exists approve_target_proposal(uuid, uuid)",
      "drop function if exists upsert_expenditure_estimate(uuid, jsonb)",
      "revoke update (status, decided_at, decided_by) on table target_proposals from authenticated",
      "create policy expenditure_estimates_rw on expenditure_estimates for all to authenticated",
      "create policy target_proposals_rw on target_proposals for all to authenticated"]],
    ["activity_context up", AC_UP, ["expenditure_estimates add column activity_context jsonb",
      "target_proposals add column activity_context jsonb",
      "expenditure_estimates add column learning_days_remaining integer", "check (learning_days_remaining >= 0)",
      "revoke execute on function upsert_expenditure_estimate(uuid, jsonb) from public, anon, authenticated",
      "grant execute on function upsert_expenditure_estimate(uuid, jsonb) to service_role",
      "revoke execute on function write_target_proposal(uuid, date, uuid, jsonb) from public, anon, authenticated",
      "grant execute on function write_target_proposal(uuid, date, uuid, jsonb) to service_role"]],
    ["activity_context down", AC_DOWN, ["create or replace function upsert_expenditure_estimate",
      "create or replace function write_target_proposal", "drop column if exists activity_context",
      "drop column if exists learning_days_remaining"]],
  ])("%s", (_n, src, terms) => terms.forEach((t) => expect(src).toContain(t)));

  it("preserves caller guards, negative constraints, and provenance copy", () => {
    expect([P6_UP.includes("drop policy target_profiles_rw"), P6_UP.includes("alter table target_profiles"),
      P6_DOWN.includes("drop table"), AC_UP.includes("grant update (activity_context)")]).toEqual([false, false, false, false]);
    expect(P6_UP).toContain("perform _sync_assert_caller(p_user_id)");
    expect(P6_UP).toContain("'engine_proposal'");
    expect([P6_UP.match(/next_change_seq\(p_user_id\)/g)?.length, P6_UP.match(/insert into change_log/g)?.length]).toEqual([2, 2]);
    expect(AC_UP).toMatch(/select activity_context[\s\S]*from expenditure_estimates[\s\S]*user_id = p_user_id/);
    expect(AC_UP).not.toMatch(/grant\s+(?:insert|delete)\s+on\s+table\s+(?:expenditure_estimates|target_proposals)\s+to\s+authenticated/i);
  });
});
