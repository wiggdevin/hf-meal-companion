// [needs branch]
import { beforeAll, describe, expect, it } from "vitest";
import { proposalBase, seedRevision } from "@/tests/helpers/proposal-base";
import { adminClient, createTestUsers, HAS_BRANCH, resetUser } from "@/tests/helpers/supabase";
import { activityCtx, proposed } from "./_fixtures";
import { ensureJobRuns } from "./job-runs-fixture";

const run = HAS_BRANCH ? describe : describe.skip;
run("the weekly job on a real branch", () => {
  let userId = "";
  let admin: ReturnType<typeof adminClient>;
  beforeAll(async () => {
    ensureJobRuns(); admin = adminClient(); userId = (await createTestUsers()).a.userId;
    await resetUser(userId); process.env.CRON_SECRET = "branch-secret"; process.env.ESTIMATOR_ENABLED = "1";
  });
  const upsert = (local_date: string, extra: Record<string, unknown> = {}) => admin.rpc("upsert_expenditure_estimate", {
    p_user_id: userId, p_row: { local_date, status: "estimating", tdee_kcal: 2250, weight_trend_kg: 57.4,
      intake_avg_kcal: 2200, intake_completeness: 1, qualified_days: 21, weigh_in_count: 21, confidence: 1,
      reason: null, engine_version: "exp-1.0.0", ...extra } });

  it("upserts one estimate per user/date and denies browser insert or upsert RPC", async () => {
    await upsert("2026-09-14"); await upsert("2026-09-14");
    expect((await admin.from("expenditure_estimates").select("id").eq("user_id", userId)
      .eq("local_date", "2026-09-14")).data).toHaveLength(1);
    const { a } = await createTestUsers(), row = { local_date: "2026-09-15", status: "estimating", engine_version: "exp-1.0.0" };
    expect((await a.client.from("expenditure_estimates").insert({ user_id: userId, ...row })).error).not.toBeNull();
    expect((await a.client.rpc("upsert_expenditure_estimate",
      { p_user_id: userId, p_row: { ...row, local_date: "2026-09-16" } })).error).not.toBeNull();
  });

  it("persists activity provenance, copies to proposals, enforces cross-user denial and weekly uniqueness", async () => {
    const users = await createTestUsers();
    const ctx = activityCtx({ asOf: "2026-09-17", currentStepsAvg: 4_800, currentDays: 7, baselineDays: 28,
      deviationPct: -0.4, activeKcal7dAvg: 300, activeKcalDays: 7, residualKcal: -122 });
    const { data: estimateId, error: estErr } = await upsert("2026-09-17", {
      tdee_kcal: 1960, intake_avg_kcal: 2130, engine_version: "exp-2.0.0", activity_context: ctx, learning_days_remaining: 0 });
    expect(estErr).toBeNull();
    expect((await users.a.client.from("expenditure_estimates").select("activity_context, learning_days_remaining")
      .eq("id", estimateId)).data?.[0]).toEqual({ activity_context: ctx, learning_days_remaining: 0 });
    expect((await users.b.client.from("expenditure_estimates").select("id").eq("id", estimateId)).data).toEqual([]);
    expect((await users.a.client.from("expenditure_estimates")
      .update({ activity_context: { ...ctx, band: "higher" } }).eq("id", estimateId)).error).not.toBeNull();
    await seedRevision(admin, userId);
    const { data: proposalId, error: propErr } = await admin.rpc("write_target_proposal", {
      p_user_id: userId, p_week_start: "2026-12-07", p_based_on_estimate_id: estimateId,
      p_proposed: proposed(), p_base_target_profile_id: await proposalBase(admin, userId) });
    expect(propErr).toBeNull();
    expect((await admin.from("target_proposals").select("activity_context").eq("id", proposalId).single())
      .data?.activity_context).toEqual(ctx);
    expect((await users.b.client.from("target_proposals").select("id").eq("id", proposalId)).data).toEqual([]);
    await admin.from("target_proposals").update({ status: "rejected", decided_at: new Date().toISOString() }).eq("id", proposalId);
    const dup = { user_id: userId, week_start: "2026-09-21", status: "pending", proposed: proposed() };
    expect((await admin.from("target_proposals").insert(dup)).error).toBeNull();
    expect((await admin.from("target_proposals").insert(dup)).error?.code).toBe("23505");
  });
});
