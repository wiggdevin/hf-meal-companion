/** Formula BMR/TDEE seeds from the frozen target revision or live user_settings (goal always maintain). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { bmr, isoDay, tdee, type EnergyProfile } from "@/lib/profile/energy";
import { BODY_FAT_SOURCES, type BodyFatSource } from "@/lib/types";
import { activeProfile } from "@/lib/server/targets";
import { targetSeedFromProfile } from "@/lib/targets/revision";

const SEXES = new Set(["female", "male", "unspecified"]);
const ACTIVITY_LEVELS = new Set(["sedentary", "light", "moderate", "active", "very_active"]);
const positive = (v: unknown) => Number.isFinite(Number(v)) && Number(v) > 0;
// Squash IEEE noise (e.g. 1337.5 * 1.4 -> 1873) to match lib/profile/energy.ts.
const whole = (v: number) => Math.round(Number(v.toFixed(6)));
const datePrefix = (asOf: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(String(asOf)) ? String(asOf).slice(0, 10) : undefined);

export type SeedSource = "revision" | "live_profile";
type ProfileSeed = { tdeeKcal: number; bmrKcal: number };

export async function seedFor(client: SupabaseClient, userId: string, asOf: unknown): Promise<(ProfileSeed & { source: SeedSource }) | null> {
  const active = await activeProfile(client, userId, datePrefix(asOf));
  const frozen = active ? targetSeedFromProfile(active) : null;
  if (frozen) return { tdeeKcal: frozen.initialTdeeKcal, bmrKcal: frozen.bmrKcal, source: "revision" };
  const live = await profileSeedFor(client, userId, asOf);
  return live ? { ...live, source: "live_profile" } : null;
}

export async function profileSeedFor(client: SupabaseClient, userId: string, asOf: unknown): Promise<ProfileSeed | null> {
  const { data, error } = await client.from("user_settings")
    .select("sex, birth_year, height_cm, weight_kg, body_fat_pct, body_fat_source, body_fat_measured_on, activity_level")
    .eq("user_id", userId).maybeSingle();
  if (error) throw error;
  const bodyFat = data?.body_fat_pct == null ? null : Number(data.body_fat_pct);
  const birthYear = Number(data?.birth_year);
  if (!data || !SEXES.has(data.sex) || !Number.isFinite(birthYear) || birthYear < 1900 || !positive(data.height_cm)
    || !positive(data.weight_kg) || (bodyFat !== null && !(bodyFat >= 0 && bodyFat < 100))
    || !ACTIVITY_LEVELS.has(String(data.activity_level))) return null;
  const profile: EnergyProfile = {
    sex: data.sex, birthYear, heightCm: Number(data.height_cm), weightKg: Number(data.weight_kg), bodyFatPct: bodyFat,
    bodyFatSource: (BODY_FAT_SOURCES as readonly string[]).includes(String(data.body_fat_source)) ? data.body_fat_source as BodyFatSource : null,
    bodyFatMeasuredOn: isoDay(data.body_fat_measured_on), activityLevel: data.activity_level as EnergyProfile["activityLevel"],
    goal: "maintain", goalRateBpWeek: 0,
  };
  const day = datePrefix(asOf);
  const date = day ? new Date(`${day}T12:00:00Z`) : new Date();
  return { tdeeKcal: whole(tdee(profile, date)), bmrKcal: whole(bmr(profile, date)) };
}

export const profileTdeeFor = async (client: SupabaseClient, userId: string, asOf: unknown): Promise<number | null> =>
  (await seedFor(client, userId, asOf))?.tdeeKcal ?? null;
