import "../tenancy/local-only";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { adminClient, HAS_BRANCH, userClient } from "../helpers/supabase";
import { pointRequestClientAtBranch, sessionCookieFor } from "../log/fixtures";
import { prepareSampleHistory } from "@/scripts/readiness/craft-nutrition";
import { nutritionReview } from "@/lib/server/prototype-nutrition";
import { activeProfile } from "@/lib/server/targets";
import { POST } from "@/app/api/proposals/[id]/decide/route";

vi.mock("server-only", () => ({}));
const created: string[] = [];
const enabled = HAS_BRANCH && process.env.CRAFT_PROTOTYPE_DB === "1";
describe.skipIf(!enabled)("Craft nutrition with real logs, scale data and revisions", () => {
  afterEach(async () => {
    for (const userId of created.splice(0)) {
      const { error } = await adminClient().auth.admin.deleteUser(userId);
      if (error) throw error;
    }
  });

  it.each(["reject", "approve"])("replays without writing, then handles %s once", async decision => {
    pointRequestClientAtBranch();
    const db = adminClient();
    const email = "craft-history-" + randomUUID() + "@example.test";
    const password = randomUUID();
    const { data: { user }, error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !user) throw error ?? new Error("Missing test user");
    const id = user.id;
    created.push(id);
    const client = await userClient({ id, email, password });
    expect(await nutritionReview(client, id)).toMatchObject({ target: null, current: null, proposal: null });
    // Start three days ago, then restart twice. Extend the sample without replacing the pending decision.
    await prepareSampleHistory(db, id, new Date(Date.now() - 3 * 86_400_000));
    const original = await db.from("target_proposals").select("id").eq("user_id", id).single();
    expect(original.error).toBeNull();
    await prepareSampleHistory(db, id);
    await prepareSampleHistory(db, id);
    const logs = await db.from("log_entries").select("local_date").eq("user_id", id);
    expect(new Set(logs.data?.map(r => r.local_date)).size).toBe(logs.data?.length);
    const before = await activeProfile(client, id);
    const state = await nutritionReview(client, id);
    expect(state.current).toMatchObject({ kcal: 2400, qualifiedDays: 28, weighInCount: 28, missingIntake: 0 });
    expect(state.partial).toMatchObject({ qualifiedDays: 14, weighInCount: 28, missingIntake: 14 });
    expect(state.stale).toMatchObject({ status: "held", qualifiedDays: 0, weighInCount: 0, missingIntake: 28 });
    expect(state.stale?.kcal).toBeGreaterThan(0);
    expect(state.proposal?.status).toBe("pending");
    expect(await activeProfile(client, id)).toEqual(before);
    const proposalId = state.proposal!.id;
    expect(proposalId).toBe(original.data?.id);
    const headers = { cookie: await sessionCookieFor(client), "x-smc-account": id };
    const decide = () => POST(new Request("http://localhost/api/proposals/" + proposalId + "/decide", {
      method: "POST", headers, body: JSON.stringify({ decision, expectedStatus: "pending" }),
    }), { params: Promise.resolve({ id: proposalId }) });
    const response = await decide();
    expect(response.status, (await response.json()).error).toBe(200);
    expect((await decide()).status).toBe(409);
    await prepareSampleHistory(db, id);
    const after = await activeProfile(client, id);
    if (decision === "approve") {
      expect(after?.id).not.toBe(before?.id);
      expect(after?.authored_by).toBe("engine_proposal");
      expect(after?.kcal_train).toBe(state.proposal?.proposed.kcalTrain);
      expect(after?.kcal_rest).toBe(state.proposal?.proposed.kcalRest);
    } else expect(after).toEqual(before);
    expect((await nutritionReview(client, id)).proposal).toBeNull();
    const rows = await client.from("target_profiles").select("id").eq("user_id", id);
    expect(rows.data).toHaveLength(decision === "approve" ? 2 : 1);
  }, 30_000);
});
