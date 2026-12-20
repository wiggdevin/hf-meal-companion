// tests/proposals/rls-decide.test.ts — [needs branch]
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adminClient, createTestUsers, HAS_BRANCH, resetUser } from "@/tests/helpers/supabase";
import { seedFloorProfile } from "@/tests/helpers/floor-profile";
import { decideProposal } from "@/lib/server/proposals";
import { proposalBase, seedRevision } from "@/tests/helpers/proposal-base";
import { approve, insertProposal, PROPOSED, statusOf } from "./_db";

const run = HAS_BRANCH ? describe : describe.skip;
run("target_proposals RLS — a client UPDATE is only a reject", () => {
  let admin: ReturnType<typeof adminClient>;
  let users: Awaited<ReturnType<typeof createTestUsers>>;
  let week = 0;
  const seed = async () => insertProposal(admin, users.a.userId, PROPOSED,
    await proposalBase(admin, users.a.userId), `2026-11-${String(2 + (week += 1)).padStart(2, "0")}`);

  beforeAll(async () => {
    admin = adminClient(); users = await createTestUsers();
    await Promise.all([resetUser(users.a.userId), resetUser(users.b.userId)]);
  });
  beforeEach(async () => {
    await resetUser(users.a.userId);
    await seedFloorProfile(admin, users.a.userId, { goal: "maintain" });
    await seedRevision(admin, users.a.userId);
  });

  it("blocks direct approve/proposed rewrites while allowing narrow reject and security-definer approve", async () => {
    const id = await seed();
    expect((await users.a.client.from("target_proposals").update({ status: "approved" })
      .eq("id", id).select("id, status")).error).not.toBeNull();
    expect((await users.a.client.from("target_proposals").update({
      status: "rejected", decided_by: users.a.userId, decided_at: new Date().toISOString(),
      proposed: { ...PROPOSED, kcalTrain: 9999 },
    }).eq("id", id).select("id")).error).not.toBeNull();
    const { data } = await admin.from("target_proposals").select("status, proposed").eq("id", id).single();
    expect([data?.status, (data?.proposed as typeof PROPOSED).kcalTrain]).toEqual(["pending", 2250]);

    expect(await decideProposal(users.a.client, users.a.userId, id, { decision: "reject", expectedStatus: "pending" }))
      .toEqual({ status: "rejected", targetProfileId: null });
    expect((await admin.from("target_proposals").select("status, decided_by").eq("id", id).single()).data)
      .toEqual({ status: "rejected", decided_by: users.a.userId });

    const ok = await seed();
    const out = await approve(users.a.client, users.a.userId, ok);
    expect([out.status, Boolean(out.targetProfileId), await statusOf(admin, ok)]).toEqual(["approved", true, "approved"]);
  });
});
