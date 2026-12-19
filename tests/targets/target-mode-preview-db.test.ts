// DATA-2: Targets sheet preview equals the revision the checked writer stores (local stack only).
import "../tenancy/local-only";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, HAS_BRANCH, userClient } from "../helpers/supabase";
import { gramsModeKcal, previewGrams, targetModeRequest } from "@/components/TargetModeSheet";
import { authorTargets, floorsFor } from "@/lib/server/targets";
import type { GramTargets } from "@/lib/targets/percent";
import { dbRow } from "./_db-harness";

const run = HAS_BRANCH ? describe : describe.skip;
const [NOON, PCT, GRAMS] = [new Date("2026-12-08T12:00:00.000Z"),
  { proteinPct: 30, fatPct: 30, carbPct: 40 }, { proteinG: 150, fatG: 64, carbG: 206 }];
const day = (kcal: number, g: GramTargets) => ({ kcal, protein: g.proteinG, carbs: g.carbG, fat: g.fatG });

run("Targets sheet preview against the checked writer (database)", () => {
  let [admin, client]: SupabaseClient[] = [];
  let userId = "";
  beforeAll(async () => {
    admin = adminClient();
    const [email, password] = [`target-preview-${crypto.randomUUID()}@meal-companion.test`, `Local-${crypto.randomUUID()}-1`];
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw created.error ?? new Error("no user");
    userId = created.data.user.id;
    client = await userClient({ id: userId, email, password });
    expect((await admin.from("user_settings").upsert({ user_id: userId, time_zone: "UTC", first_opened_at: "2026-11-01T00:00:00Z",
      sex: "female", birth_year: 1980, weight_kg: 70, height_cm: 170, activity_level: "moderate", goal: "maintain",
      training_weekdays: [1, 3] })).error).toBeNull();
    const m = { kcal: 2000, protein: 150, fat: 64, carbs: 206 };
    expect((await admin.rpc("write_target_revision_checked", { p_user_id: userId, p_row: dbRow({
      effective_from: "2026-12-08", input_weight_kg: 70, input_training_weekdays: [1, 3], input_goal: "maintain",
    }, { training: m, rest: m }) })).error).toBeNull();
  });
  afterAll(async () => { if (userId) await admin.auth.admin.deleteUser(userId); });

  it("percent mode: both days saved as previewed", async () => {
    const preview = previewGrams(2400, 2000, PCT, await floorsFor(client, userId));
    expect(preview.ok).toBe(true);
    const saved = await authorTargets(client, userId,
      targetModeRequest("percent", { kcalTrain: 2400, kcalRest: 2000, grams: GRAMS }, PCT, GRAMS, NOON));
    expect(saved.resolved).toEqual({ training: day(2400, preview.training), rest: day(2000, preview.rest) });
    expect(saved.resolved.rest).toEqual({ kcal: 2000, protein: 180, carbs: 140, fat: 80 });
  });
  it("grams mode: both days saved at the calories the sheet shows", async () => {
    const stepped = { ...GRAMS, proteinG: 155, carbG: 216 };
    const shown = gramsModeKcal({ kcalTrain: 2000, kcalRest: 2000, grams: GRAMS }, stepped);
    const saved = await authorTargets(client, userId,
      targetModeRequest("grams", { kcalTrain: 2000, kcalRest: 2000, grams: GRAMS }, PCT, stepped, NOON));
    expect(saved.resolved).toEqual({ training: day(shown.kcalTrain, stepped),
      rest: day(shown.kcalRest, { ...stepped, carbG: 206 }) });
  });
});
