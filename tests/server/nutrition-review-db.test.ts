import "../tenancy/local-only";
import { createHash, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/proposals/[id]/decide/route";
import { buildProposal } from "@/lib/proposal";
import { addIsoDays, isoDateIn } from "@/lib/server/account-day";
import { runEstimate } from "@/lib/server/expenditure";
import { weighInsKg } from "@/lib/server/health-daily";
import { mondayOf } from "@/lib/server/jobs";
import { applyLogEntry } from "@/lib/server/log";
import { nutritionReview } from "@/lib/server/nutrition-review";
import { recomputeDerivedTarget } from "@/lib/server/target-recompute";
import { activeProfile } from "@/lib/server/targets";
import { adminClient, anonClient, HAS_BRANCH, userClient } from "../helpers/supabase";
import { pointRequestClientAtBranch, seedCatalogFood, sessionCookieFor } from "../log/fixtures";

vi.mock("server-only", () => ({}));

const ZONE = "America/Los_Angeles";
const created: string[] = [];

const checked = <T,>({ data, error }: { data: T; error: unknown }) => {
  if (error || data === null) throw new Error("Fixture write or read failed");
  return data;
};

function stableId(value: string) {
  const hex = createHash("sha256").update(value).digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

async function seedReviewHistory(db: ReturnType<typeof adminClient>, id: string, clock = new Date()) {
  const user = await db.auth.admin.getUserById(id);
  const email = user.data.user?.email ?? "";
  if (!/^nutrition-review-[\da-f-]+@example\.test$/.test(email)) {
    throw new Error("Expected disposable nutrition-review test account");
  }
  const prior = checked(await db.from("target_proposals").select("status").eq("user_id", id));
  if (prior.some((p) => p.status !== "pending")) return;
  const now = clock.toISOString();
  const settings = checked(await db.from("user_settings").select("first_opened_at").eq("user_id", id));
  if (!settings.length) {
    checked(await db.from("user_settings").insert({
      user_id: id,
      time_zone: ZONE,
      first_opened_at: now,
      onboarded_at: now,
      birth_year: 1990,
      sex: "female",
      height_cm: 170,
      weight_kg: 70,
      activity_level: "moderate",
      goal: "maintain",
      training_weekdays: [1, 3, 5],
    }).select("user_id"));
  }
  const asOf = isoDateIn(ZONE, clock);
  const dates = Array.from({ length: 56 }, (_, i) => addIsoDays(asOf, i - 56));
  const from = prior.length ? isoDateIn(ZONE, new Date(settings[0].first_opened_at)) : dates[0];
  if (from >= asOf) return;
  const existing = checked(await db.from("log_entries").select("local_date").eq("user_id", id)
    .gte("local_date", from).lt("local_date", asOf));
  const occupied = new Set(existing.map((row) => row.local_date));
  const weighed = new Set((await weighInsKg(db, id, from, asOf)).map((entry) => entry.date));
  const missing = dates.filter((date) => date >= from && !occupied.has(date));
  if (!missing.length && prior.length) return;
  if (!await activeProfile(db, id, asOf)) await recomputeDerivedTarget(db, id, { today: dates[0] });
  const active = await activeProfile(db, id, asOf);
  if (!active || active.goal_rate_bp_week !== 0) throw new Error("Expected a derived maintenance target");

  const sourceId = stableId(`${id}-scale`);
  checked(await db.from("health_sources").upsert({
    id: sourceId,
    user_id: id,
    kind: "manual",
    device_label: "Sample scale",
  }, { onConflict: "id" }).select("id"));
  const withoutScale = missing.filter((date) => !weighed.has(date));
  if (withoutScale.length) {
    checked(await db.from("health_samples").upsert(withoutScale.map((date) => ({
      id: stableId(`${id}${date}weight`),
      user_id: id,
      source_id: sourceId,
      type: "body_mass",
      unit: "kg",
      value: 70,
      tz: ZONE,
      start_time: `${date}T16:00:00Z`,
      end_time: `${date}T16:00:00Z`,
    })), { onConflict: "id", ignoreDuplicates: true }).select("id"));
  }

  const client = anonClient();
  const link = await db.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error) throw new Error("Could not prepare fixture sign-in");
  const verified = await client.auth.verifyOtp({ type: "magiclink", token_hash: link.data.properties.hashed_token });
  if (verified.data.user?.id !== id) throw new Error("Fixture identity mismatch");
  const total = await seedCatalogFood(db, id, {
    sourceId: "nutrition-review-day",
    description: "Sample daily total",
    per100g: { energy_kcal: 240, protein: 12, carbohydrate: 30, fat_total: 8 },
  });
  for (const date of missing) {
    const result = await applyLogEntry(client, id, {
      entry_id: stableId(`${id}${date}`),
      eaten_at: `${date}T20:00:00Z`,
      tz: ZONE,
      local_date: date,
      slot: "meal-1",
      method: "search",
      items: [{
        id: stableId(`${id}${date}item`),
        seq: 1,
        food_ref_id: total.foodRefId,
        food_revision_id: total.revisionId,
        grams: 1000,
        qty: 1000,
        unit: "g",
      }],
    });
    if (result.status !== "ok") throw new Error("Fixture food log rejected");
  }
  if (prior.length) return;
  const estimate = await runEstimate(db, id, asOf, { weighIns: weighInsKg, timeZone: ZONE });
  const built = buildProposal({ estimate, active });
  if (built.kind !== "proposal") throw new Error("Fixture did not produce a proposal");
  const row = checked(await db.from("expenditure_estimates").select("id")
    .eq("user_id", id).eq("local_date", asOf).single());
  checked(await db.rpc("write_target_proposal", {
    p_user_id: id,
    p_week_start: mondayOf(asOf),
    p_based_on_estimate_id: row.id,
    p_proposed: built.proposed,
    p_base_target_profile_id: active.id,
  }));
}

describe.skipIf(!HAS_BRANCH)("Nutrition review with real logs, scale data and revisions", () => {
  afterEach(async () => {
    for (const userId of created.splice(0)) {
      const { error } = await adminClient().auth.admin.deleteUser(userId);
      if (error) throw error;
    }
  });

  it.each(["reject", "approve"])("replays without writing, then handles %s once", async (decision) => {
    pointRequestClientAtBranch();
    const db = adminClient();
    const email = `nutrition-review-${randomUUID()}@example.test`;
    const password = randomUUID();
    const { data: { user }, error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !user) throw error ?? new Error("Missing test user");
    const id = user.id;
    created.push(id);
    const client = await userClient({ id, email, password });
    expect(await nutritionReview(client, id)).toMatchObject({ target: null, current: null, proposal: null });
    // Start three days ago, then restart twice. Extend the sample without replacing the pending decision.
    await seedReviewHistory(db, id, new Date(Date.now() - 3 * 86_400_000));
    const original = await db.from("target_proposals").select("id").eq("user_id", id).single();
    expect(original.error).toBeNull();
    await seedReviewHistory(db, id);
    await seedReviewHistory(db, id);
    const logs = await db.from("log_entries").select("local_date").eq("user_id", id);
    expect(new Set(logs.data?.map((r) => r.local_date)).size).toBe(logs.data?.length);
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
    const decide = () => POST(new Request(`http://localhost/api/proposals/${proposalId}/decide`, {
      method: "POST",
      headers,
      body: JSON.stringify({ decision, expectedStatus: "pending" }),
    }), { params: Promise.resolve({ id: proposalId }) });
    const response = await decide();
    expect(response.status, (await response.json()).error).toBe(200);
    expect((await decide()).status).toBe(409);
    await seedReviewHistory(db, id);
    const after = await activeProfile(client, id);
    if (decision === "approve") {
      expect(after?.id).not.toBe(before?.id);
      expect(after?.authored_by).toBe("engine_proposal");
      expect(after?.kcal_train).toBe(state.proposal?.proposed.kcalTrain);
      expect(after?.kcal_rest).toBe(state.proposal?.proposed.kcalRest);
    } else {
      expect(after).toEqual(before);
    }
    expect((await nutritionReview(client, id)).proposal).toBeNull();
    const rows = await client.from("target_profiles").select("id").eq("user_id", id);
    expect(rows.data).toHaveLength(decision === "approve" ? 2 : 1);
  }, 30_000);
});
