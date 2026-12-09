// tests/proposals/stale-proposal-db.test.ts — [needs branch]
// Audit 2026-12-08 L5-1 / L5-2: a pending proposal is built on the revision in force when the weekly
// job ran. A later revision (a pace hold's 0-pace recompute, a manual edit) makes it stale, and
// approving it replaced the newer numbers (W006 dates an approval on the account's today). The
// proposal now records its base revision; the approval refuses it unless that base is still the
// revision in force, the weekly job's insert refuses a base already replaced, and a new revision
// (other than the approval's own) rejects the pending proposal (migration 20270110100000).
import "@/tests/tenancy/local-only";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, anonClient, HAS_BRANCH } from "@/tests/helpers/supabase";
import { recomputeDerivedTarget } from "@/lib/server/target-recompute";
import { activeProfile, authorTargets, restoreTargetRevision } from "@/lib/server/targets";
import { decideProposal } from "@/lib/server/proposals";
import { accountDay } from "@/lib/server/account-day";

const run = HAS_BRANCH ? describe : describe.skip;

type Base = Record<string, unknown> & { kcal_train: number; kcal_rest: number };

/** The weekly job's row shape: `deltaKcal` per day on top of `base`, protein and fat unchanged. */
function proposalOn(base: Base, deltaKcal: number) {
  const proteinG = Number(base.protein_g);
  const fatG = Number(base.fat_g);
  const kcalTrain = base.kcal_train + deltaKcal;
  return { kcalTrain, kcalRest: base.kcal_rest + deltaKcal, proteinG, fatG,
    carbG: Math.round((kcalTrain - 4 * proteinG - 9 * fatG) / 4),
    deltaKcalTrain: deltaKcal, deltaKcalRest: deltaKcal, raisedToFloor: false };
}

run("stale target proposals (L5-1, L5-2)", () => {
  let admin: SupabaseClient;
  const made: string[] = [];
  const stamp = Date.now();

  async function account(tag: string, settings: Record<string, unknown>) {
    const email = `stale-proposal-${tag}-${stamp}@meal-companion.test`;
    const password = "stale-proposal-password-1";
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw created.error ?? new Error("no user");
    const userId = created.data.user.id;
    made.push(userId);
    const client = anonClient();
    const signed = await client.auth.signInWithPassword({ email, password });
    if (signed.error) throw signed.error;
    const { error } = await admin.from("user_settings").upsert({
      user_id: userId, first_opened_at: "2026-09-01T00:00:00Z", onboarded_at: "2026-09-02T00:00:00Z",
      time_zone: "America/Denver", height_cm: 175, birth_year: 1985, sex: "male",
      weight_kg: 90, activity_level: "moderate", training_weekdays: [1, 3, 5], ...settings,
    });
    if (error) throw error;
    expect((await recomputeDerivedTarget(client, userId)).status).toBe("written");
    const today = (await accountDay(client, userId, { purpose: "stale proposal test" })).date;
    const base = (await activeProfile(client, userId, today)) as unknown as Base;
    return { userId, client, today, base };
  }

  /** A pending proposal built on revision `baseId` (null: a row from before the base existed). */
  async function insertProposal(userId: string, proposed: object, baseId: string | null,
      weekStart = "2026-11-30") {
    const { data, error } = await admin.from("target_proposals").insert({
      user_id: userId, week_start: weekStart, status: "pending", proposed,
      base_target_profile_id: baseId,
    }).select("id").single();
    expect(error).toBeNull();
    return (data as { id: string }).id;
  }

  async function statusOf(id: string) {
    const { data } = await admin.from("target_proposals").select("status").eq("id", id).single();
    return (data as { status: string }).status;
  }

  function nextDay(date: string) {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }

  async function proposalRevisions(userId: string) {
    const { data } = await admin.from("target_profiles").select("id")
      .eq("user_id", userId).eq("target_source", "proposal");
    return data ?? [];
  }

  beforeAll(() => { admin = adminClient(); });
  afterAll(async () => {
    for (const id of made) await admin.auth.admin.deleteUser(id).catch(() => undefined);
  });

  it("a pace hold rejects a pending deficit proposal, and approving it keeps the hold's targets", async () => {
    const { userId, client, today, base } = await account("hold",
      { goal: "lose_fat", goal_rate_bp_week: -75 });
    expect(Number(base.goal_rate_bp_week)).toBeLessThan(0);
    const proposalId = await insertProposal(userId, proposalOn(base, -140), base.id as string);

    const cp = await admin.from("constraint_profiles").upsert({ user_id: userId, conditions: ["Pregnant"] });
    expect(cp.error).toBeNull();
    expect((await recomputeDerivedTarget(client, userId)).status).toBe("written");
    const hold = (await activeProfile(client, userId, today))!;
    expect(Number(hold.goal_rate_bp_week)).toBe(0);

    expect(await statusOf(proposalId)).toBe("rejected");
    await expect(decideProposal(client, userId, proposalId,
      { decision: "approve", expectedStatus: "pending" })).rejects.toMatchObject({ status: 409 });

    const after = (await activeProfile(client, userId, today))!;
    expect(after.id).toBe(hold.id);
    expect(after.kcal_train).toBe(hold.kcal_train);
    expect(await proposalRevisions(userId)).toHaveLength(0);
  });

  it("a manual edit rejects a pending proposal, and approving it keeps the edit", async () => {
    const { userId, client, today, base } = await account("edit", { goal: "maintain", goal_rate_bp_week: 0 });
    const proposalId = await insertProposal(userId, proposalOn(base, 150), base.id as string);

    const proteinG = Number(base.protein_g) + 40;
    const fatG = Number(base.fat_g);
    const kcalTrain = base.kcal_train - 300;
    await authorTargets(client, userId, { mode: "grams", effectiveFrom: today, kcalTrain,
      kcalRest: base.kcal_rest - 300,
      grams: { proteinG, fatG, carbG: Math.round((kcalTrain - 4 * proteinG - 9 * fatG) / 4) } });
    const mine = (await activeProfile(client, userId, today))!;
    expect(Number(mine.protein_g)).toBe(proteinG);

    expect(await statusOf(proposalId)).toBe("rejected");
    await expect(decideProposal(client, userId, proposalId,
      { decision: "approve", expectedStatus: "pending" })).rejects.toMatchObject({ status: 409 });

    const after = (await activeProfile(client, userId, today))!;
    expect(after.id).toBe(mine.id);
    expect(Number(after.protein_g)).toBe(proteinG);
    expect(after.kcal_train).toBe(kcalTrain);
    expect(Number(after.pin_protein_g)).toBe(Number(mine.pin_protein_g));
  });

  // Sol review of PR #296 (finding 2): a revision scheduled before the proposal was built comes into
  // force on a later day. No row is inserted then, so only the approval's base check can see it. The
  // day arriving is simulated by moving the scheduled revision's date to today.
  it("refuses a proposal once a revision scheduled earlier comes into force", async () => {
    const { userId, client, today, base } = await account("scheduled", { goal: "maintain", goal_rate_bp_week: 0 });
    const tomorrow = nextDay(today);
    const proteinG = Number(base.protein_g);
    const fatG = Number(base.fat_g);
    const kcalTrain = base.kcal_train - 200;
    await authorTargets(client, userId, { mode: "grams", effectiveFrom: tomorrow, kcalTrain,
      kcalRest: base.kcal_rest - 200,
      grams: { proteinG, fatG, carbG: Math.round((kcalTrain - 4 * proteinG - 9 * fatG) / 4) } });
    const scheduled = (await activeProfile(client, userId, tomorrow))!;
    expect(scheduled.id).not.toBe(base.id);
    expect((await activeProfile(client, userId, today))!.id).toBe(base.id);

    // The weekly job builds on today's revision, after the scheduled one was written.
    const proposalId = await insertProposal(userId, proposalOn(base, 150), base.id as string);
    expect(await statusOf(proposalId)).toBe("pending");

    const moved = await admin.from("target_profiles").update({ effective_from: today })
      .eq("id", scheduled.id);
    expect(moved.error).toBeNull();
    expect((await activeProfile(client, userId, today))!.id).toBe(scheduled.id);
    expect(await statusOf(proposalId)).toBe("pending");

    await expect(decideProposal(client, userId, proposalId,
      { decision: "approve", expectedStatus: "pending" }))
      .rejects.toMatchObject({ status: 409, code: "stale_proposal" });
    expect(await statusOf(proposalId)).toBe("rejected");
    expect((await activeProfile(client, userId, today))!.id).toBe(scheduled.id);
    expect(await proposalRevisions(userId)).toHaveLength(0);
  });

  // Finding 1: a pending row with no base (written before this migration) is refused, never approved.
  it("refuses a proposal with no base revision", async () => {
    const { userId, client, today, base } = await account("nobase", { goal: "maintain", goal_rate_bp_week: 0 });
    const proposalId = await insertProposal(userId, proposalOn(base, 150), null);

    await expect(decideProposal(client, userId, proposalId,
      { decision: "approve", expectedStatus: "pending" }))
      .rejects.toMatchObject({ status: 409, code: "stale_proposal" });
    expect(await statusOf(proposalId)).toBe("rejected");
    expect((await activeProfile(client, userId, today))!.id).toBe(base.id);
    expect(await proposalRevisions(userId)).toHaveLength(0);
  });

  // Finding 1: the weekly job reads the revision, awaits, then writes. A revision that lands in
  // between makes the new proposal stale before anyone sees it; the RPC rejects it at once.
  it("the weekly job's write refuses a base that is no longer in force", async () => {
    const { userId, client, today, base } = await account("jobrace", { goal: "maintain", goal_rate_bp_week: 0 });
    const proteinG = Number(base.protein_g) + 20;
    const fatG = Number(base.fat_g);
    const kcalTrain = base.kcal_train - 100;
    await authorTargets(client, userId, { mode: "grams", effectiveFrom: today, kcalTrain,
      kcalRest: base.kcal_rest - 100,
      grams: { proteinG, fatG, carbG: Math.round((kcalTrain - 4 * proteinG - 9 * fatG) / 4) } });
    const mine = (await activeProfile(client, userId, today))!;

    const write = (week: string, baseId: string | null) => admin.rpc("write_target_proposal", {
      p_user_id: userId, p_week_start: week, p_based_on_estimate_id: null,
      p_proposed: proposalOn(base, 150), p_base_target_profile_id: baseId });

    const stale = await write("2026-11-23", base.id as string);
    expect(stale.error).toBeNull();
    expect(stale.data).toBeNull();
    const missing = await write("2026-11-30", null);
    expect(missing.error).toBeNull();
    expect(missing.data).toBeNull();
    const { data: rows } = await admin.from("target_proposals").select("week_start, status")
      .eq("user_id", userId).order("week_start");
    expect(rows).toEqual([
      { week_start: "2026-11-23", status: "rejected" },
      { week_start: "2026-11-30", status: "rejected" },
    ]);

    const fresh = await write("2026-12-07", mine.id);
    expect(fresh.error).toBeNull();
    expect(typeof fresh.data).toBe("string");
    expect(await statusOf(fresh.data as string)).toBe("pending");
  });

  // Sol review of PR #296 (finding 3): only the approval's own revision is exempt. A restored copy of
  // an approved plan is also target_source 'proposal', and it must reject the pending proposal.
  it("a restored proposal revision rejects the pending proposal", async () => {
    const { userId, client, today, base } = await account("restore", { goal: "maintain", goal_rate_bp_week: 0 });
    const first = await insertProposal(userId, proposalOn(base, 150), base.id as string, "2026-11-23");
    expect((await decideProposal(client, userId, first,
      { decision: "approve", expectedStatus: "pending" })).status).toBe("approved");
    // A real approval carries its estimate's weight trend; this test's proposal has no estimate, and
    // a revision with no input weight cannot be restored.
    const trend = await admin.from("target_profiles")
      .update({ input_weight_kg: 90, input_weight_source: "trend" })
      .eq("user_id", userId).eq("target_source", "proposal");
    expect(trend.error).toBeNull();
    const approved = (await activeProfile(client, userId, today))!;
    expect(approved.target_source).toBe("proposal");

    const second = await insertProposal(userId, proposalOn(approved as unknown as Base, 100),
      approved.id, "2026-11-30");
    await restoreTargetRevision(client, userId, approved.id, today);
    const restored = (await activeProfile(client, userId, today))!;
    expect(restored.id).not.toBe(approved.id);
    expect(restored.target_source).toBe("proposal");
    expect(await statusOf(second)).toBe("rejected");
  });

  // The base is the guarantee, so the user's own client must not be able to move it.
  it("a signed-in user cannot change a proposal's base revision", async () => {
    const { userId, client, base } = await account("rebase", { goal: "maintain", goal_rate_bp_week: 0 });
    const proposalId = await insertProposal(userId, proposalOn(base, 150), null);
    const own = await client.from("target_proposals")
      .update({ base_target_profile_id: base.id }).eq("id", proposalId);
    expect(own.error).not.toBeNull();
    const { data } = await admin.from("target_proposals").select("base_target_profile_id")
      .eq("id", proposalId).single();
    expect(data).toEqual({ base_target_profile_id: null });
  });

  it("still approves a proposal built on the revision in force", async () => {
    const { userId, client, today, base } = await account("normal", { goal: "maintain", goal_rate_bp_week: 0 });
    const proposalId = await insertProposal(userId, proposalOn(base, 150), base.id as string);

    const out = await decideProposal(client, userId, proposalId,
      { decision: "approve", expectedStatus: "pending" });
    expect(out.status).toBe("approved");
    expect(await statusOf(proposalId)).toBe("approved");
    const after = (await activeProfile(client, userId, today))!;
    expect(after.target_source).toBe("proposal");
    expect(after.kcal_train).toBe(base.kcal_train + 150);
  });
});
