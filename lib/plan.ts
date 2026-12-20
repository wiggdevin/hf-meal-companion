/** Pure calendar-date → day-type, slot-list, and slot-time schedule logic. */
import { targetRevisionOn } from "@/lib/targets/revision";
import type { DayType, SlotId, Settings } from "./types";
const MEAL_IDS: SlotId[] = ["meal-1", "meal-2", "meal-3", "meal-4", "meal-5", "meal-6"];
const LAYOUT_TIMES: Record<number, string[]> = {
  2: ["09:00", "18:00"], 3: ["08:00", "12:30", "18:30"], 4: ["08:00", "11:30", "15:00", "18:30"],
  5: ["07:30", "10:30", "13:30", "16:30", "19:30"], 6: ["07:00", "09:30", "12:00", "14:30", "17:00", "19:30"],
};
export type LayoutSettings = Partial<Pick<Settings, "mealsPerDay" | "activeTargetProfile" | "targetHistory" | "targetHistorySince">>;
export type ResolvedSlotTime = { slot: SlotId; time: string };
const localDateOnly = (dateStr: string) => {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const timeToMinutes = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};
const minutesToTime = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
export function dayTypeFor(
  date: string, override?: DayType, settings?: Partial<Pick<Settings, "trainingWeekdays">>,
): DayType {
  if (override) return override;
  return settings?.trainingWeekdays?.includes(localDateOnly(date).getDay()) ? "training-10" : "rest";
}
function layoutProfile(settings: LayoutSettings, date?: string): Settings["activeTargetProfile"] | undefined {
  const current = settings.activeTargetProfile;
  if (!date || !settings.targetHistory || (current && typeof current.revision !== "number")) return current;
  return targetRevisionOn({
    activeTargetProfile: current ?? null, targetHistory: settings.targetHistory,
    targetHistorySince: settings.targetHistorySince,
  }, date);
}
export function mealCountFor(settings: LayoutSettings, date?: string): number {
  const chosen = settings.mealsPerDay;
  if (Number.isInteger(chosen) && chosen! >= 2 && chosen! <= 6) return chosen!;
  const kcal = layoutProfile(settings, date)?.training?.kcal;
  return kcal == null || kcal <= 1800 ? 3 : kcal <= 2600 ? 4 : 5;
}
export const shiftForFirstMeal = (
  firstMealTime: string, settings: Partial<Pick<Settings, "mealsPerDay" | "activeTargetProfile">> = {},
): number | null => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(firstMealTime)
  ? timeToMinutes(firstMealTime) - timeToMinutes(LAYOUT_TIMES[mealCountFor(settings)][0]) : null;
export const slotListFor = (_dayType: DayType, settings?: LayoutSettings, date?: string): SlotId[] =>
  MEAL_IDS.slice(0, settings ? mealCountFor(settings, date) : 3);
export const shiftTime = (time: string, shiftMinutes: number): string =>
  minutesToTime(Math.min(23 * 60 + 59, Math.max(0, timeToMinutes(time) + shiftMinutes)));
export function resolveSlotTimes(
  dayType: DayType, settings: Pick<Settings, "slotTimes" | "shiftMinutes"> & LayoutSettings, date?: string,
): ResolvedSlotTime[] {
  const base = LAYOUT_TIMES[mealCountFor(settings, date)];
  return slotListFor(dayType, settings, date).map((slot, i) => {
    const baseTime = settings.slotTimes[slot] ?? base[i];
    if (!baseTime) throw new Error(`No base time configured for slot "${slot}" on day type "${dayType}"`);
    return { slot, time: settings.shiftMinutes ? shiftTime(baseTime, settings.shiftMinutes) : baseTime };
  });
}
