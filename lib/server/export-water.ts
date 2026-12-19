import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TargetProfile } from "@/lib/api-types";
import { dayTypeFor } from "@/lib/plan";
import { targetsFromProfile } from "@/lib/server/targets";
import type { WaterGoalSettings } from "@/lib/water";
import { resolveWaterGoal, waterWeightKg } from "@/lib/water-goal";
import { waterPrefsOfDietPrefs } from "@/lib/water-prefs";
import { dayTypeOverrides, decodeDateCursor, encodeTextCursor, loadDayTypeOverrides, loadTargetProfiles, profileForDate } from "@/lib/server/export-targets";
import { fetchUpTo } from "@/lib/server/paged-read";
import { readUserSettings, rowValues } from "@/lib/server/query-helpers";
import type { ExportJson, ExportOpts } from "@/lib/server/export";
import type { DayType } from "@/lib/types";

export { dayTypeOverrides };
export type ExportWaterGoals = { goal_training_cups: number; goal_rest_cups: number; forDate: (localDate: string) => number };
export type WaterExportRow = { local_date: string; cups: number; goal: number; goal_training_cups: number; goal_rest_cups: number };
export const WATER_COLUMNS = ["local_date", "cups", "goal", "goal_training_cups", "goal_rest_cups"];
export const waterRowValues = (row: WaterExportRow) => rowValues(WATER_COLUMNS, row);
type WaterSettingsRow = WaterGoalSettings & { training_weekdays?: number[] | null; weight_kg?: number | string | null; diet_prefs?: unknown };
const revisionInputs = (p: TargetProfile | null) => (p ? targetsFromProfile(p).revision?.inputs ?? null : null);
export function waterGoalsFor(
  settings: WaterSettingsRow | null | undefined, overrides: ReadonlyMap<string, DayType>,
  revisionWeightKg?: number | string | null, profiles: readonly TargetProfile[] = [],
): ExportWaterGoals {
  const stored = settings ?? undefined; const prefs = waterPrefsOfDietPrefs(stored?.diet_prefs);
  const goal = (dayType: DayType, weight: number | string | null | undefined) =>
    resolveWaterGoal({ dayType, stored, prefs, weightKg: waterWeightKg(weight, stored?.weight_kg) }).cups;
  return {
    goal_training_cups: goal("training-10", revisionWeightKg), goal_rest_cups: goal("rest", revisionWeightKg),
    forDate: (localDate) => {
      const inputs = revisionInputs(profileForDate(profiles, localDate));
      return goal(dayTypeFor(localDate, overrides.get(localDate), { trainingWeekdays: inputs?.trainingWeekdays ?? stored?.training_weekdays }),
        inputs ? inputs.weightKg : revisionWeightKg);
    },
  };
}
export async function streamWater(client: SupabaseClient, userId: string, opts: ExportOpts): Promise<ExportJson<WaterExportRow>> {
  const cursor = opts.cursor ? decodeDateCursor(opts.cursor) : undefined;
  const [all, settings] = await Promise.all([
    fetchUpTo<{ local_date: string; cups: number }>(opts.limit + 1, (after, size) => {
      let q = client.from("water_log").select("local_date, cups").eq("user_id", userId);
      if (opts.from) q = q.gte("local_date", opts.from);
      if (opts.to) q = q.lte("local_date", opts.to);
      const floor = after?.local_date ?? cursor;
      if (floor) q = q.gt("local_date", floor);
      return q.order("local_date", { ascending: true }).limit(size);
    }),
    readUserSettings<WaterSettingsRow>(client, userId, "water_goal_cups, water_goal_cups_training, water_goal_cups_rest, training_weekdays, weight_kg, diet_prefs"),
  ]);
  const page = all.slice(0, opts.limit);
  const [overrides, profiles] = await Promise.all([
    loadDayTypeOverrides(client, userId, page.map((d) => d.local_date)),
    loadTargetProfiles(client, userId, page.at(-1)?.local_date),
  ]);
  const goals = waterGoalsFor(settings, overrides, revisionInputs(profiles.at(-1) ?? null)?.weightKg, profiles);
  const last = page.at(-1);
  return {
    rows: page.map((d) => ({ local_date: d.local_date, cups: Number(d.cups), goal: goals.forDate(d.local_date),
      goal_training_cups: goals.goal_training_cups, goal_rest_cups: goals.goal_rest_cups })),
    notices: [], next_cursor: all.length > opts.limit && last ? encodeTextCursor(last.local_date) : null,
  };
}
