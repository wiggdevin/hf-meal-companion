// tests/proposals/branch-decide.test.ts — [needs branch]
import { beforeAll, describe, expect, it } from "vitest";
import { adminClient, createTestUsers, HAS_BRANCH, resetUser } from "@/tests/helpers/supabase";
import { ProposalConflictError } from "@/lib/server/proposals";
import { seedFloorProfile } from "@/tests/helpers/floor-profile";
import { activeTargets, today } from "@/lib/server/targets";
import { proposalBase } from "@/tests/helpers/proposal-base";
import { approve, insertProposal, PROPOSED } from "./_db";

const run = HAS_BRANCH ? describe : describe.skip;
run("approve_target_proposal on a real branch", () => {
  let admin: ReturnType<typeof adminClient>;
  let users: Awaited<ReturnType<typeof createTestUsers>>;
  let proposalId = "";
  const countPropProfiles = async (uid: string) =>
    (await admin.from("target_profiles").select("id").eq("user_id", uid).eq("authored_by", "engine_proposal")).data;

  beforeAll(async () => {
    admin = adminClient();
    users = await createTestUsers();
    await Promise.all([resetUser(users.a.userId), resetUser(users.b.userId)]);
    await seedFloorProfile(admin, users.a.userId, { goal: "maintain" });
    await admin.from("target_profiles").insert({ user_id: users.a.userId, effective_from: "2026-09-01",
      kcal_train: 2200, kcal_rest: 1750, authored_by: "user", mode: "grams", protein_g: 135, fat_g: 85,
      carb_g: 200, protein_g_min: 135 });
    proposalId = await insertProposal(admin, users.a.userId, PROPOSED, await proposalBase(admin, users.a.userId), today());
  });

  it("approves atomically (1 profile, 2 adjacent change_log rows) and updates GET /api/targets", async () => {
    expect((await activeTargets(users.a.client, users.a.userId))?.resolved.training.kcal).toBe(2200);
    expect((await approve(users.a.client, users.a.userId, proposalId)).status).toBe("approved");
    expect(await countPropProfiles(users.a.userId)).toHaveLength(1);
    const { data: log } = await admin.from("change_log").select("entity, seq").eq("user_id", users.a.userId)
      .in("entity", ["target_profiles", "target_proposals"]).order("seq", { ascending: true });
    expect(log?.map((r) => r.entity)).toEqual(["target_profiles", "target_proposals"]);
    expect((log?.[1].seq as number) - (log?.[0].seq as number)).toBe(1);
    const after = await activeTargets(users.a.client, users.a.userId);
    expect([after?.resolved.training.kcal, after?.resolved.training.protein]).toEqual([2250, 135]);
  });

  it("409s duplicate approve and 404s another user without extra writes", async () => {
    await expect(approve(users.a.client, users.a.userId, proposalId)).rejects.toBeInstanceOf(ProposalConflictError);
    expect(await countPropProfiles(users.a.userId)).toHaveLength(1);
    await expect(approve(users.b.client, users.b.userId, proposalId)).rejects.toMatchObject({ status: 404 });
    expect((await admin.from("target_profiles").select("id").eq("user_id", users.b.userId)).data).toHaveLength(0);
  });

  it("approves a proposal built on a trend weight and records it as 'trend' (PR #241 r1)", async () => {
    const { data: est, error } = await admin.from("expenditure_estimates").insert({
      user_id: users.a.userId, local_date: "2026-09-12", status: "estimating", tdee_kcal: 2250,
      confidence: 1, engine_version: "exp-1.0.0", weight_trend_kg: 80.4,
    }).select("id").single();
    expect(error).toBeNull();
    const id = await insertProposal(admin, users.a.userId, PROPOSED, await proposalBase(admin, users.a.userId),
      "2099-01-05", { based_on_estimate_id: est?.id });
    expect((await approve(users.a.client, users.a.userId, id)).status).toBe("approved");
    const { data: row } = await admin.from("target_profiles").select("input_weight_kg, input_weight_source")
      .eq("user_id", users.a.userId).order("effective_from", { ascending: false })
      .order("rev", { ascending: false }).limit(1).single();
    expect(row).toMatchObject({ input_weight_source: "trend" });
    expect(Number(row?.input_weight_kg)).toBeCloseTo(80.4);
  });
});
