// tests/proposals/stale-proposal-db.test.ts — [needs branch]
import "@/tests/tenancy/local-only";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, anonClient, HAS_BRANCH } from "@/tests/helpers/supabase";
import { recomputeDerivedTarget } from "@/lib/server/target-recompute";
import { activeProfile, authorTargets, restoreTargetRevision } from "@/lib/server/targets";
import { accountDay } from "@/lib/server/account-day";
import { approve, insertProposal, proposalOn, statusOf } from "./_db";

const run = HAS_BRANCH ? describe : describe.skip;
type Base = Record<string, unknown> & { id: string; kcal_train: number; kcal_rest: number };
const editTargets = (c: SupabaseClient, uid: string, effectiveFrom: string, base: Base, dKcal: number, dProtein = 0) => {
  const [proteinG, fatG, kcalTrain] = [Number(base.protein_g) + dProtein, Number(base.fat_g), base.kcal_train + dKcal];
  return authorTargets(c, uid, { mode: "grams", effectiveFrom, kcalTrain, kcalRest: base.kcal_rest + dKcal,
    grams: { proteinG, fatG, carbG: Math.round((kcalTrain - 4 * proteinG - 9 * fatG) / 4) } });
};
const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

run("stale target proposals (L5-1, L5-2)", () => {
  let admin: SupabaseClient;
  const made: string[] = [];
  const stamp = Date.now();
  const propRevs = async (uid: string) =>
    (await admin.from("target_profiles").select("id").eq("user_id", uid).eq("target_source", "proposal")).data ?? [];
  const active = async (c: SupabaseClient, uid: string, day: string) => (await activeProfile(c, uid, day))!;

  async function account(tag: string, settings = { goal: "maintain", goal_rate_bp_week: 0 }) {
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
    return { userId, client, today, base: (await active(client, userId, today)) as unknown as Base };
  }

  beforeAll(() => { admin = adminClient(); });
  afterAll(async () => { for (const id of made) await admin.auth.admin.deleteUser(id).catch(() => undefined); });

  it("pace hold and manual edit reject pending proposals and keep newer targets", async () => {
    const h = await account("hold", { goal: "lose_fat", goal_rate_bp_week: -75 });
    expect(Number(h.base.goal_rate_bp_week)).toBeLessThan(0);
    const hId = await insertProposal(admin, h.userId, proposalOn(h.base, -140), h.base.id, "2026-11-30");
    expect((await admin.from("constraint_profiles").upsert({ user_id: h.userId, conditions: ["Pregnant"] })).error).toBeNull();
    expect((await recomputeDerivedTarget(h.client, h.userId)).status).toBe("written");
    const hold = await active(h.client, h.userId, h.today);
    expect([Number(hold.goal_rate_bp_week), await statusOf(admin, hId)]).toEqual([0, "rejected"]);
    await expect(approve(h.client, h.userId, hId)).rejects.toMatchObject({ status: 409 });
    const hAfter = await active(h.client, h.userId, h.today);
    expect([hAfter.id, hAfter.kcal_train, await propRevs(h.userId)]).toEqual([hold.id, hold.kcal_train, []]);

    const e = await account("edit");
    const eId = await insertProposal(admin, e.userId, proposalOn(e.base, 150), e.base.id, "2026-11-30");
    await editTargets(e.client, e.userId, e.today, e.base, -300, 40);
    const mine = await active(e.client, e.userId, e.today);
    expect([Number(mine.protein_g), await statusOf(admin, eId)]).toEqual([Number(e.base.protein_g) + 40, "rejected"]);
    await expect(approve(e.client, e.userId, eId)).rejects.toMatchObject({ status: 409 });
    const eAfter = await active(e.client, e.userId, e.today);
    expect([eAfter.id, Number(eAfter.protein_g), eAfter.kcal_train, Number(eAfter.pin_protein_g)])
      .toEqual([mine.id, Number(mine.protein_g), e.base.kcal_train - 300, Number(mine.pin_protein_g)]);
  });

  it("refuses scheduled-in-force and null-base proposals and rejects stale RPC writes", async () => {
    const s = await account("scheduled");
    const tomorrow = nextDay(s.today);
    await editTargets(s.client, s.userId, tomorrow, s.base, -200);
    const scheduled = await active(s.client, s.userId, tomorrow);
    expect(scheduled.id).not.toBe(s.base.id);
    expect((await active(s.client, s.userId, s.today)).id).toBe(s.base.id);
    const sId = await insertProposal(admin, s.userId, proposalOn(s.base, 150), s.base.id, "2026-11-30");
    expect((await admin.from("target_profiles").update({ effective_from: s.today }).eq("id", scheduled.id)).error).toBeNull();
    expect([(await active(s.client, s.userId, s.today)).id, await statusOf(admin, sId)]).toEqual([scheduled.id, "pending"]);
    await expect(approve(s.client, s.userId, sId)).rejects.toMatchObject({ status: 409, code: "stale_proposal" });
    expect([await statusOf(admin, sId), (await active(s.client, s.userId, s.today)).id, await propRevs(s.userId)])
      .toEqual(["rejected", scheduled.id, []]);

    const nb = await account("nobase");
    const nbId = await insertProposal(admin, nb.userId, proposalOn(nb.base, 150), null, "2026-11-30");
    await expect(approve(nb.client, nb.userId, nbId)).rejects.toMatchObject({ status: 409, code: "stale_proposal" });
    expect([await statusOf(admin, nbId), (await active(nb.client, nb.userId, nb.today)).id, await propRevs(nb.userId)])
      .toEqual(["rejected", nb.base.id, []]);

    const jr = await account("jobrace");
    await editTargets(jr.client, jr.userId, jr.today, jr.base, -100, 20);
    const mine = await active(jr.client, jr.userId, jr.today);
    const write = (week: string, baseId: string | null) => admin.rpc("write_target_proposal", {
      p_user_id: jr.userId, p_week_start: week, p_based_on_estimate_id: null,
      p_proposed: proposalOn(jr.base, 150), p_base_target_profile_id: baseId,
    });
    for (const [week, baseId] of [["2026-11-23", jr.base.id], ["2026-11-30", null]] as const) {
      const r = await write(week, baseId);
      expect([r.error, r.data]).toEqual([null, null]);
    }
    expect((await admin.from("target_proposals").select("week_start, status").eq("user_id", jr.userId).order("week_start")).data)
      .toEqual([{ week_start: "2026-11-23", status: "rejected" }, { week_start: "2026-11-30", status: "rejected" }]);
    const fresh = await write("2026-12-07", mine.id);
    expect([fresh.error, typeof fresh.data, await statusOf(admin, fresh.data as string)]).toEqual([null, "string", "pending"]);
  });

  it("restored proposal rejects pending, user cannot rebase, and fresh proposal still approves", async () => {
    const r = await account("restore");
    const first = await insertProposal(admin, r.userId, proposalOn(r.base, 150), r.base.id, "2026-11-23");
    expect((await approve(r.client, r.userId, first)).status).toBe("approved");
    expect((await admin.from("target_profiles").update({ input_weight_kg: 90, input_weight_source: "trend" })
      .eq("user_id", r.userId).eq("target_source", "proposal")).error).toBeNull();
    const approved = await active(r.client, r.userId, r.today);
    const second = await insertProposal(admin, r.userId, proposalOn(approved as unknown as Base, 100), approved.id, "2026-11-30");
    await restoreTargetRevision(r.client, r.userId, approved.id, r.today);
    const restored = await active(r.client, r.userId, r.today);
    expect(restored.id).not.toBe(approved.id);
    expect([approved.target_source, restored.target_source, await statusOf(admin, second)])
      .toEqual(["proposal", "proposal", "rejected"]);

    const rb = await account("rebase");
    const nulled = await insertProposal(admin, rb.userId, proposalOn(rb.base, 150), null, "2026-11-30");
    expect((await rb.client.from("target_proposals").update({ base_target_profile_id: rb.base.id }).eq("id", nulled)).error)
      .not.toBeNull();
    expect((await admin.from("target_proposals").select("base_target_profile_id").eq("id", nulled).single()).data)
      .toEqual({ base_target_profile_id: null });

    const n = await account("normal");
    const ok = await insertProposal(admin, n.userId, proposalOn(n.base, 150), n.base.id, "2026-11-30");
    expect([(await approve(n.client, n.userId, ok)).status, await statusOf(admin, ok)]).toEqual(["approved", "approved"]);
    const after = await active(n.client, n.userId, n.today);
    expect([after.target_source, after.kcal_train]).toEqual(["proposal", n.base.kcal_train + 150]);
  });
});
