import type { Settings } from "@/lib/types";
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
export type ScheduleRow = { slot_times: Record<string, string>; shift_minutes: number };
function clocksOf(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string" && CLOCK.test(entry[1]))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
function shiftOf(raw: unknown): number {
  const shift = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  return Number.isFinite(shift) ? shift : 0;
}
export function scheduleFieldsFromRow(row: { slot_times?: unknown; shift_minutes?: unknown } | null | undefined):
  { slotTimes: Settings["slotTimes"]; shiftMinutes: number } {
  return { slotTimes: clocksOf(row?.slot_times) as Settings["slotTimes"],
    shiftMinutes: shiftOf(row?.shift_minutes) };
}
export function scheduleRowFromSettings(settings: Partial<Pick<Settings, "slotTimes" | "shiftMinutes">>):
  ScheduleRow {
  return { slot_times: clocksOf(settings.slotTimes), shift_minutes: Math.round(shiftOf(settings.shiftMinutes)) };
}
export function scheduleSignature(settings: Partial<Pick<Settings, "slotTimes" | "shiftMinutes">> | undefined): string {
  return JSON.stringify(scheduleRowFromSettings(settings ?? {}));
}
