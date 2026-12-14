/** Seed only the launcher's dedicated synthetic history. Never overwrite a tester's decisions. */
import { createHash } from "node:crypto";
import { adminClient } from "@/lib/server/admin";
import { addIsoDays, isoDateIn } from "@/lib/server/account-day";
import { recomputeDerivedTarget } from "@/lib/server/target-recompute";
import { activeProfile } from "@/lib/server/targets";
import { runEstimate } from "@/lib/server/expenditure";
import { weighInsKg } from "@/lib/server/health-daily";
import { applyLogEntry } from "@/lib/server/log";
import { mondayOf } from "@/lib/server/jobs";
import { buildProposal } from "@/lib/proposal";
import { seedCatalogFood } from "@/tests/log/fixtures";
import { anonClient } from "@/tests/helpers/supabase";

const zone = "America/Los_Angeles";
const checked = <T>({ data, error }: { data: T; error: unknown }) => {
  if (error || data === null) throw new Error("Fixture write or read failed");
  return data;
};

function stableId(value: string) {
  const hex = createHash("sha256").update(value).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), "4" + hex.slice(13, 16), "8" + hex.slice(17, 20), hex.slice(20, 32)].join("-");
}

export async function seedHistory() {
  const local = "http://127.0.0.1:57321";
  if (process.env.CRAFT_PROTOTYPE_DB !== "1" || process.env.SUPABASE_URL !== local ||
      process.env.SUPABASE_TEST_URL !== local) throw new Error("Local Craft stack required");
  const db = adminClient();
  const { data: { users }, error } = await db.auth.admin.listUsers({ perPage: 1000 });
  if (error) throw new Error("Could not load demo accounts");
  const id = users.find(u => u.email === "craft-history@example.test")?.id;
  if (!id) throw new Error("Missing synthetic account");
  await prepareSampleHistory(db, id);
}

export async function prepareSampleHistory(db: ReturnType<typeof adminClient>, id: string, clock = new Date()) {
  const url = new URL(process.env.SUPABASE_TEST_URL ?? "");
  if (process.env.CRAFT_PROTOTYPE_DB !== "1" || !["127.0.0.1", "localhost"].includes(url.hostname) ||
      process.env.SUPABASE_URL !== url.origin) throw new Error("Expected local test stack");
  const user = await db.auth.admin.getUserById(id);
  if (!/^craft-history(?:-[\da-f-]+)?@example\.test$/.test(user.data.user?.email ?? "")) {
    throw new Error("Expected fixture account");
  }
  const prior = checked(await db.from("target_proposals").select("status").eq("user_id", id));
  if (prior.some(p => p.status !== "pending")) return;
  const now = clock.toISOString();
  const settings = checked(await db.from("user_settings").select("first_opened_at").eq("user_id", id));
  if (!settings.length) {
    checked(await db.from("user_settings").insert({ user_id: id, time_zone: zone, first_opened_at: now,
      onboarded_at: now, birth_year: 1990, sex: "female", height_cm: 170, weight_kg: 70,
      activity_level: "moderate", goal: "maintain", training_weekdays: [1, 3, 5] }).select("user_id"));
  }
  const asOf = isoDateIn(zone, clock);
  const dates = Array.from({ length: 56 }, (_, i) => addIsoDays(asOf, i - 56));
  // A tester's log or scale reading takes precedence over the sample for that day.
  const from = prior.length ? isoDateIn(zone, new Date(settings[0].first_opened_at)) : dates[0];
  if (from >= asOf) return;
  const existing = checked(await db.from("log_entries").select("local_date").eq("user_id", id)
    .gte("local_date", from).lt("local_date", asOf));
  const occupied = new Set(existing.map(row => row.local_date));
  const weighed = new Set((await weighInsKg(db, id, from, asOf)).map(entry => entry.date));
  const missing = dates.filter(date => date >= from && !occupied.has(date));
  if (!missing.length && prior.length) return;
  if (!await activeProfile(db, id, asOf)) await recomputeDerivedTarget(db, id, { today: dates[0] });
  const active = await activeProfile(db, id, asOf);
  if (!active || active.goal_rate_bp_week !== 0) throw new Error("Expected a derived maintenance target");

  const sourceId = stableId(id + "-scale");
  checked(await db.from("health_sources").upsert({ id: sourceId, user_id: id, kind: "manual",
    device_label: "Sample scale" }, { onConflict: "id" }).select("id"));
  const withoutScale = missing.filter(date => !weighed.has(date));
  if (withoutScale.length) checked(await db.from("health_samples").upsert(withoutScale.map(date => ({
    id: stableId(id + date + "weight"), user_id: id, source_id: sourceId, type: "body_mass",
    unit: "kg", value: 70, tz: zone, start_time: date + "T16:00:00Z", end_time: date + "T16:00:00Z",
  })), { onConflict: "id", ignoreDuplicates: true }).select("id"));

  // The duplicate check relies on account-scoped reads, even on a disposable stack.
  const client = anonClient();
  const link = await db.auth.admin.generateLink({ type: "magiclink", email: user.data.user!.email! });
  if (link.error) throw new Error("Could not prepare fixture sign-in");
  const verified = await client.auth.verifyOtp({ type: "magiclink", token_hash: link.data.properties.hashed_token });
  if (verified.data.user?.id !== id) throw new Error("Fixture identity mismatch");
  const total = await seedCatalogFood(db, id, { sourceId: "craft-day", description: "Sample daily total",
    per100g: { energy_kcal: 240, protein: 12, carbohydrate: 30, fat_total: 8 } });
  for (const date of missing) {
    const result = await applyLogEntry(client, id, {
      entry_id: stableId(id + date), eaten_at: date + "T20:00:00Z", tz: zone, local_date: date,
      slot: "meal-1", method: "search", items: [{ id: stableId(id + date + "item"), seq: 1,
        food_ref_id: total.foodRefId, food_revision_id: total.revisionId, grams: 1000, qty: 1000, unit: "g" }],
    });
    if (result.status !== "ok") throw new Error("Fixture food log rejected");
  }
  if (prior.length) return;
  const estimate = await runEstimate(db, id, asOf, { weighIns: weighInsKg, timeZone: zone });
  const built = buildProposal({ estimate, active });
  if (built.kind !== "proposal") throw new Error("Fixture did not produce a proposal");
  const row = checked(await db.from("expenditure_estimates").select("id")
    .eq("user_id", id).eq("local_date", asOf).single());
  checked(await db.rpc("write_target_proposal", { p_user_id: id, p_week_start: mondayOf(asOf),
    p_based_on_estimate_id: row.id, p_proposed: built.proposed, p_base_target_profile_id: active.id }));
  console.log("Synthetic account prepared. The proposal is still pending.");
}

if (process.argv[1]?.endsWith("/craft-nutrition.ts")) seedHistory().catch(() => {
  console.error("Could not prepare the synthetic history.");
  process.exitCode = 1;
});
