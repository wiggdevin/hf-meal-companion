/** The days behind the coach's charts of sleep, steps, water and training, for one person. Only days that hold something. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BodyChart, BodyPoint } from "@/lib/coach/blocks/hydrate-body-chart";
import { localDateOf } from "@/lib/health/daily";
import { withoutManualCopies, workoutMinutes } from "@/lib/health/workouts";
import { nightsByMorning, sleepReach } from "@/lib/server/coach-body";
import { mergedDays } from "@/lib/server/health-daily";
import { listManualSleep, listWorkouts } from "@/lib/server/workouts";
import { waterPrefsOfDietPrefs, waterUnitFor } from "@/lib/water-prefs";
import { waterValue, type WaterUnit } from "@/lib/water-units";

type Read = { points: BodyPoint[]; waterUnit?: WaterUnit };
export async function readBodyChart(
  client: SupabaseClient, userId: string, chart: BodyChart, { start, end }: { start: string; end: string }, clock: { tz: string; today: string },
): Promise<Read> {
  /** Still being counted today. A night and a workout are over when they are recorded. */
  const open = (date: string) => date === clock.today ? { partial: true as const } : {};
  if (chart === "sleep_trend") {
    const reach = sleepReach(start, end);
    const [merged, typed] = await Promise.all([mergedDays(client, userId, reach.from, reach.to, ["sleep_asleep"]), listManualSleep(client, userId, reach.from, reach.to)]);
    return { points: [...nightsByMorning(merged, typed, clock.tz, start, end)].flatMap(([date, { slept }]) => slept === null ? [] : [{ date, value: slept }]) };
  }
  if (chart === "steps_trend") {
    const days = await mergedDays(client, userId, start, end, ["step_count"]);
    return { points: days.flatMap((d) => typeof d.steps === "number" ? [{ date: d.local_date, value: d.steps, ...open(d.local_date) }] : []) };
  }
  if (chart === "water_trend") {
    const [water, settings] = await Promise.all([
      client.from("water_log").select("local_date, cups").eq("user_id", userId).gte("local_date", start).lte("local_date", end),
      client.from("user_settings").select("diet_prefs").eq("user_id", userId).maybeSingle(),
    ]);
    const failed = water.error ?? settings.error;
    if (failed) throw failed;
    const waterUnit = waterUnitFor(waterPrefsOfDietPrefs((settings.data as { diet_prefs?: unknown } | null)?.diet_prefs), null);
    const rows = (water.data ?? []) as { local_date: string; cups: number | string }[];
    return { waterUnit, points: rows.flatMap((w) => Number.isFinite(Number(w.cups)) ? [{ date: w.local_date, value: waterValue(Number(w.cups), waterUnit), ...open(w.local_date) }] : []) };
  }
  const byDay = new Map<string, { value: number; count: number }>();
  for (const w of withoutManualCopies(await listWorkouts(client, userId, start, end))) {
    const date = localDateOf(w.start, w.tz), held = byDay.get(date) ?? { value: 0, count: 0 };
    byDay.set(date, { value: held.value + workoutMinutes(w), count: held.count + 1 });
  }
  return { points: [...byDay].map(([date, day]) => ({ date, ...day })) };
}
