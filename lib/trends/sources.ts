// Readers for trends water log, water goal, and uncached health window (null on unreadable).
import { rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { fetchDaily } from "@/lib/health-client";
import type { DailyHealthRow } from "@/lib/health/contract";
import { allRows, getRow } from "@/lib/sync/idb";
import { USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import { waterGoalWeightKg } from "@/lib/today/water-and-weight";
import type { WaterGoalSettings } from "@/lib/water";
import { resolveWaterGoal, waterWeightKg } from "@/lib/water-goal";
import { waterPrefsOfDietPrefs } from "@/lib/water-prefs";
import type { DayType, Store } from "@/lib/types";

export type HealthWindow = { status: "ok"; rows: DailyHealthRow[] } | { status: "off" | "unavailable" };

export async function readWaterWindow(h: AccountHandle, dates: readonly string[]): Promise<Map<string, number> | null> {
  try {
    const wanted = new Set(dates);
    const out = new Map<string, number>();
    for (const row of await allRows(h, "water_log")) {
      const date = typeof row.local_date === "string" ? row.local_date : null;
      const cups = row.cups == null ? NaN : Number(row.cups);
      if (date && Number.isFinite(cups) && wanted.has(date) && !row.deleted_at) out.set(date, cups);
    }
    return out;
  } catch (e) { rethrowAccountChanged(e); return null; }
}

export async function readWaterGoal(h: AccountHandle): Promise<((date: string, dayType: DayType, store?: Store) => number) | null> {
  try {
    const row = (await getRow(h, "user_settings", USER_SETTINGS_KEY)) as (Record<string, unknown> & WaterGoalSettings) | undefined;
    if (!row) return null;
    const stored: WaterGoalSettings = { water_goal_cups: row.water_goal_cups ?? null, water_goal_cups_training: row.water_goal_cups_training ?? null, water_goal_cups_rest: row.water_goal_cups_rest ?? null };
    const prefs = waterPrefsOfDietPrefs(row.diet_prefs);
    // The weight known on that date, as the cup on Today reads it: a weigh-in comes before the profile.
    return (date, dayType, store) => resolveWaterGoal({ dayType, stored, prefs, weightKg: waterWeightKg(waterGoalWeightKg(date, store?.settings, store?.days), row.weight_kg) }).cups;
  } catch (e) { rethrowAccountChanged(e); return null; }
}

export async function readHealthWindow(h: AccountHandle, from: string, to: string, opts: { fetchImpl?: typeof fetch } = {}): Promise<HealthWindow> {
  const out = await fetchDaily(h, from, to, { cache: false, fetchImpl: opts.fetchImpl });
  return out.disabled ? { status: "off" } : out.response ? { status: "ok", rows: out.response.days } : { status: "unavailable" };
}

export const hasHealthField = (rows: readonly DailyHealthRow[], field: "sleep_minutes" | "active_kcal" | "steps" | "body_mass_kg"): boolean =>
  rows.some((row) => typeof row[field] === "number" && Number.isFinite(row[field]));
