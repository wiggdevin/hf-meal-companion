// Fetch only the workout projection. Never copy the routine, readings or health record into training storage.
import { effortOn, temporaryOn } from "@/lib/health-week/temporary";
import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { waitingForOura } from "@/lib/oura/sync-client";
import { fetchDaily } from "@/lib/health-client";
import { combineNights } from "@/lib/health/combine-nights";
import type { Snapshot } from "@/lib/health-week/schema";
import { workoutCalendar } from "@/lib/health-week/workout-edits";
import { recoveryWeek } from "@/lib/health/recovery-week";
import { shiftCalendarDay } from "@/lib/today/calendar";
import type { ProgramDoc } from "@/lib/training/program-builder";
import type { RoutineDay } from "@/lib/training/routine-day";
import type { WorkoutMode } from "@/lib/training/set-plan";

type Saved = { snapshot: Pick<Snapshot, "start"|"days"|"nights"|"adjustment"|"temporary"|"workoutEdits"> | null };

export async function readRoutineDay(h: AccountHandle, today: string, active: ProgramDoc | null): Promise<RoutineDay | null> {
  const response = await accountFetch(h, "/api/health/routine?training=1", { cache: "no-store" });
  if (!response.ok) throw new Error("Routine unavailable");
  const { snapshot } = await accountJson<Saved>(h, response);
  if (!snapshot && !active) return null;
  const { nights } = snapshot ?? {};
  const mode: WorkoutMode = effortOn(snapshot,today) ?? "usual";
  const { on, start, changes, program } = workoutCalendar(snapshot ?? { start: today, days: [] }, active);
  const day = on(today);
  if (!active && !day && mode === "usual") return null;
  const result = await fetchDaily(h, shiftCalendarDay(today, -29), today, { cache: false, recovery: true });
  const readings = combineNights(result.response?.days ?? [], nights ?? []);
  const r = recoveryWeek(readings, today);
  const period=temporaryOn(snapshot,today);
  const base = { ...(period?.kind==="away"?{away:true}:{}), ...(period?.kind==="break"?{breakEnd:period.through}:{}),date: today, start, mode, day, changes, program, readings };
  if (result.offline || result.disabled || waitingForOura(h)) return {
    ...base, unavailable: true, recovery: r.status === "normal" ? "unknown" : r.status,
    summary: r.status === "ease" || r.status === "hold" ? r.summary : "Device sync unavailable. Avoid increases.",
  };
  return { ...base, recovery: r.status, summary: r.summary };
}
