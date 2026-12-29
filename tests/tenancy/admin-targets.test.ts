import "./local-only";
import { describe, expect, it } from "vitest";
import { activeProfile, authorTargets } from "@/lib/server/targets";
import { decideProposal } from "@/lib/server/proposals";
import { HttpError } from "@/lib/server/auth";
import { seedFloorProfile } from "../helpers/floor-profile";
import { HAS_BRANCH, HAS_DB, adminClient, mustInsert, pair, seedTarget, sortedRows } from "./_admin-canary-helpers";
const CANARY_KCAL = 3737, DATE = "2020-05-05";
const pin = { mode: "grams", effectiveFrom: DATE, kcalTrain: 2400, kcalRest: 2200,
  grams: { proteinG: 140, fatG: 70, carbG: 302 } } as const;
const extra = { target_source: "manual", input_weight_kg: 70, input_weight_source: "onboarding",
  input_training_weekdays: [1], input_activity_level: "moderate", input_goal: "maintain", formula_name: "tenancy" };
describe.skipIf(!HAS_BRANCH || !HAS_DB)("target writes (service role) stay with their account (canary)", () => {
  let bProposal = "";
  const c = pair({ purge: true, clients: true, setup: async ({ a, b }) => {
    for (const u of [a, b]) await seedFloorProfile(adminClient(), u.id, { goal: "maintain" });
    await seedTarget(a.id, "2020-01-01", 2000, { fat: 60, carbs: 265, extra });
    await seedTarget(b.id, "2020-01-01", CANARY_KCAL, { fat: 60, carbs: 265, extra });
    bProposal = (await mustInsert<{ id: string }>("target_proposals",
      { user_id: b.id, proposed: {}, week_start: "2020-05-04" })).id;
  } });
  it("A's session cannot reach the writers itself", async () => {
    for (const [name, args] of [
      ["write_target_revision", { p_user_id: c.a.id, p_row: {} }],
      ["write_target_revision_checked", { p_user_id: c.a.id, p_row: {} }],
      ["write_target_revision_if_active_checked",
        { p_user_id: c.a.id, p_row: {}, p_expected_id: null, p_expected_settings_rev: null }],
      ["write_target_revision_over_checked", { p_user_id: c.a.id, p_row: {}, p_expected_id: null }],
      ["account_floor", { p_user_id: c.a.id, p_weight_kg: 70 }],
      ["account_body_mass_kg", { p_user_id: c.a.id, p_effective_date: DATE }],
    ] as const) expect((await c.asA.rpc(name, args as Record<string, unknown>)).error?.code, name).toBe("42501");
  });
  it("A's pinned revision is written for A only; B's canary stays in force", async () => {
    const before = await sortedRows("target_profiles", c.b.id), written = await authorTargets(c.asA, c.a.id, pin);
    expect([written.resolved.training.kcal, (await activeProfile(adminClient(), c.a.id, DATE))?.id]).toEqual([2400, written.id]);
    expect(await sortedRows("target_profiles", c.b.id)).toEqual(before);
    expect((await activeProfile(adminClient(), c.b.id, DATE))?.kcal_train).toBe(CANARY_KCAL);
  });
  it("A cannot approve B's proposal: 404, and B's proposal and revisions are unchanged", async () => {
    const before = [await sortedRows("target_proposals", c.b.id), await sortedRows("target_profiles", c.b.id)];
    const refused = await decideProposal(c.asA, c.a.id, bProposal, { decision: "approve", expectedStatus: "pending" })
      .catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(HttpError); expect((refused as HttpError).status).toBe(404);
    expect([await sortedRows("target_proposals", c.b.id), await sortedRows("target_profiles", c.b.id)]).toEqual(before);
  });
  it("control: the same pinned write for B replaces B's canary", async () => {
    await authorTargets(c.asB, c.b.id, pin);
    expect((await activeProfile(adminClient(), c.b.id, DATE))?.kcal_train).not.toBe(CANARY_KCAL);
  });
});
