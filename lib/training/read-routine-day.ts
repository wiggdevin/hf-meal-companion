// Load this module only for an imported plan. Neither the health record nor its readings go in training storage.
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { waitingForOura } from "@/lib/oura/sync-client";
import { fetchDaily } from "@/lib/health-client";
import { combineNights } from "@/lib/health-week/import";
import type { Snapshot } from "@/lib/health-week/schema";
import { recoveryWeek } from "@/lib/health/recovery-week";
import { shiftCalendarDay, weekdayIndex } from "@/lib/today/calendar";
import type { RoutineDay } from "@/lib/training/routine-day";
import type { WorkoutMode } from "@/lib/training/set-plan";

type Saved = { snapshot: (Snapshot & { adjustment?: { date: string; mode: Exclude<WorkoutMode, "usual"> } }) | null };

export async function readRoutineDay(h: AccountHandle, today: string): Promise<RoutineDay | null> {
  const response = await accountFetch(h, "/api/health/routine", { cache: "no-store" });
  if (!response.ok) throw new Error("Routine unavailable");
  const { snapshot } = await accountJson<Saved>(h, response);
  if (!snapshot) return null;
  const { adjustment, start, name } = snapshot;
  const mode: WorkoutMode = adjustment?.date === today ? adjustment.mode : "usual";
  const day = snapshot.days.find((d) => d.weekday === weekdayIndex(today));
  const base = { date: today, start, name, mode, day: day && { ...day, note: "" } };
  if (mode === "rest" || day?.kind !== "lift") return { ...base, recovery: "unknown", summary: "" };
  const result = await fetchDaily(h, shiftCalendarDay(today, -29), today, { cache: false, recovery: true });
  const r = recoveryWeek(combineNights(result.response?.days ?? [], snapshot.nights), today);
  if (result.offline || result.disabled || waitingForOura(h)) return {
    ...base, unavailable: true, recovery: r.status === "normal" ? "unknown" : r.status,
    summary: r.status === "ease" || r.status === "hold" ? r.summary : "Device sync unavailable. Avoid increases.",
  };
  return { ...base, recovery: r.status, summary: r.summary };
}
