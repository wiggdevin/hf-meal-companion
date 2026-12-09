// DATA-2 (audit 2026-12-08): the Targets sheet's preview equals the revision the checked writer
// (W060) stores, for the training and the rest day, in percent and grams mode. Local test stack
// only; each run makes its own account and deletes it.
import "../tenancy/local-only";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, HAS_BRANCH, userClient } from "../helpers/supabase";
import { gramsModeKcal, previewGrams, targetModeRequest } from "@/components/TargetModeSheet";
import { authorTargets, floorsFor } from "@/lib/server/targets";
import type { GramTargets } from "@/lib/targets/percent";

const run = HAS_BRANCH ? describe : describe.skip;
const DATE = "2026-12-08";
const NOON = new Date(`${DATE}T12:00:00.000Z`);
const day = (kcal: number, g: GramTargets) => ({ kcal, protein: g.proteinG, carbs: g.carbG, fat: g.fatG });

run("Targets sheet preview against the checked writer (database)", () => {
  let admin: SupabaseClient;
  let client: SupabaseClient;
  let userId = "";

  beforeAll(async () => {
    admin = adminClient();
    const email = `target-preview-${crypto.randomUUID()}@meal-companion.test`;
    const password = `Local-${crypto.randomUUID()}-1`;
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw created.error ?? new Error("no user");
    userId = created.data.user.id;
    client = await userClient({ id: userId, email, password });
    const settings = await admin.from("user_settings").upsert({ user_id: userId, time_zone: "UTC",
      first_opened_at: "2026-11-01T00:00:00Z", sex: "female", birth_year: 1980, weight_kg: 70,
      height_cm: 170, activity_level: "moderate", goal: "maintain", training_weekdays: [1, 3] });
    expect(settings.error).toBeNull();
    const m = { kcal: 2000, protein: 150, fat: 64, carbs: 206 };
    const seed = await admin.rpc("write_target_revision_checked", { p_user_id: userId, p_row: {
      effective_from: DATE, target_source: "derived", formula_name: "profile-energy-v1",
      training_macros: m, rest_macros: m, input_weight_kg: 70, input_weight_source: "onboarding",
      input_activity_level: "moderate", input_training_weekdays: [1, 3], input_goal: "maintain",
    } });
    expect(seed.error).toBeNull();
  });

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId);
  });

  it("percent mode: both days saved as previewed", async () => {
    const pct = { proteinPct: 30, fatPct: 30, carbPct: 40 };
    const initial = { kcalTrain: 2400, kcalRest: 2000, grams: { proteinG: 150, fatG: 64, carbG: 206 } };
    const preview = previewGrams(2400, 2000, pct, await floorsFor(client, userId));
    expect(preview.ok).toBe(true);
    const saved = await authorTargets(client, userId,
      targetModeRequest("percent", initial, pct, initial.grams, NOON));
    expect(saved.resolved).toEqual({ training: day(2400, preview.training), rest: day(2000, preview.rest) });
    expect(saved.resolved.rest).toEqual({ kcal: 2000, protein: 180, carbs: 140, fat: 80 });
  });

  it("grams mode: both days saved at the calories the sheet shows", async () => {
    const grams = { proteinG: 150, fatG: 64, carbG: 206 };
    const initial = { kcalTrain: 2000, kcalRest: 2000, grams };
    const stepped = { ...grams, proteinG: 155, carbG: 216 };
    const shown = gramsModeKcal(initial, stepped);
    const saved = await authorTargets(client, userId,
      targetModeRequest("grams", initial, { proteinPct: 30, fatPct: 30, carbPct: 40 }, stepped, NOON));
    expect(saved.resolved).toEqual({ training: day(shown.kcalTrain, stepped),
      rest: day(shown.kcalRest, { ...stepped, carbG: 206 }) });
  });
});
