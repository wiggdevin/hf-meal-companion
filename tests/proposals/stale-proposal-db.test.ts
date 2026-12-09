// tests/proposals/stale-proposal-db.test.ts — [needs branch]
// Audit 2026-12-08 L5-1 / L5-2: a pending proposal is built on the revision in force when the weekly
// job ran. A later revision (a pace hold's 0-pace recompute, a manual edit) makes it stale, and
// approving it replaced the newer numbers (W006 dates an approval on the account's today). A new
// non-proposal revision now rejects the pending proposal, and the approval refuses a proposal
// older than the newest revision (backstop, migration 20270110100000).
import "@/tests/tenancy/local-only";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, anonClient, HAS_BRANCH } from "@/tests/helpers/supabase";
import { recomputeDerivedTarget } from "@/lib/server/target-recompute";
import { activeProfile, authorTargets } from "@/lib/server/targets";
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

  async function insertProposal(userId: string, proposed: object, createdAt?: string) {
    const { data, error } = await admin.from("target_proposals").insert({
      user_id: userId, week_start: "2026-11-30", status: "pending", proposed,
      ...(createdAt ? { created_at: createdAt } : {}),
    }).select("id").single();
    expect(error).toBeNull();
    return (data as { id: string }).id;
  }

  async function statusOf(id: string) {
    const { data } = await admin.from("target_proposals").select("status").eq("id", id).single();
    return (data as { status: string }).status;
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
    const proposalId = await insertProposal(userId, proposalOn(base, -140));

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
    const proposalId = await insertProposal(userId, proposalOn(base, 150));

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

  it("the approval refuses a proposal older than the newest revision (backstop) and rejects it", async () => {
    const { userId, client, today, base } = await account("backstop", { goal: "maintain", goal_rate_bp_week: 0 });
    // A row the trigger never saw: created before the revision now in force, still pending (a
    // proposal left over from before this fix, or one the weekly job wrote from a stale read).
    const proposalId = await insertProposal(userId, proposalOn(base, 150),
      new Date(Date.now() - 3_600_000).toISOString());

    await expect(decideProposal(client, userId, proposalId,
      { decision: "approve", expectedStatus: "pending" }))
      .rejects.toMatchObject({ status: 409, code: "stale_proposal" });
    expect(await statusOf(proposalId)).toBe("rejected");
    expect((await activeProfile(client, userId, today))!.id).toBe(base.id);
    expect(await proposalRevisions(userId)).toHaveLength(0);
  });

  it("still approves a proposal built on the revision in force", async () => {
    const { userId, client, today, base } = await account("normal", { goal: "maintain", goal_rate_bp_week: 0 });
    const proposalId = await insertProposal(userId, proposalOn(base, 150));

    const out = await decideProposal(client, userId, proposalId,
      { decision: "approve", expectedStatus: "pending" });
    expect(out.status).toBe("approved");
    expect(await statusOf(proposalId)).toBe("approved");
    const after = (await activeProfile(client, userId, today))!;
    expect(after.target_source).toBe("proposal");
    expect(after.kcal_train).toBe(base.kcal_train + 150);
  });
});
