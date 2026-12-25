// The program this phone holds: read, watched and asked what a date asks for. Saving one is program-client, building one program-builder;
// neither is imported here, so Today can name the day's session without them.
import { currentAccountOrNull, isAccountClosing, isCurrent, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { readAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { MAX_ROUTINE_NAME } from "@/lib/training/limits";
import type { ProgramDayDoc, ProgramDoc } from "@/lib/training/program-builder";
import type { SessionKind } from "@/lib/training/schema";

export const PROGRAM_DOC_KEY = "training-program";
export const PROGRAM_CHANGED = "jados:training-program";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function routineNameForDay(programName: string, dayName: string): string {
  const [head, tail] = [programName.trim(), dayName.trim()];
  const full = `${head} · ${tail}`;
  if (full.length <= MAX_ROUTINE_NAME) return full;
  const suffix = ` · ${tail}`;
  return `${head.slice(0, Math.max(1, MAX_ROUTINE_NAME - suffix.length)).trimEnd()}${suffix}`.slice(0, MAX_ROUTINE_NAME);
}

export function parseProgramDoc(raw: string | null): ProgramDoc | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!isObj(v) || typeof v.id !== "string" || !v.id || typeof v.templateId !== "string" || typeof v.name !== "string" || !v.name.trim()) return null;
    if (v.weeks !== 4 || !Array.isArray(v.days) || v.days.length === 0 || !isObj(v.schedule)) return null;
    if (typeof v.schedule.start !== "string" || ![2, 3, 4].includes(v.schedule.count as number) || !Array.isArray(v.schedule.weekdays)) return null;
    if (v.days.some((d) => !isObj(d) || typeof d.name !== "string" || !Array.isArray(d.exercises) || !isObj(d.guide))) return null;
    return v as ProgramDoc;
  } catch { return null; }
}

export const readActiveProgram = (h: AccountHandle): ProgramDoc | null =>
  isCurrent(h) && !isAccountClosing() ? parseProgramDoc(readAccountItem(h, PROGRAM_DOC_KEY)) : null;

export function storedActiveProgram(): string | null {
  const owner = currentAccountOrNull();
  return owner && !isAccountClosing() ? readAccountItem(owner, PROGRAM_DOC_KEY) : null;
}

export function subscribeActiveProgram(refresh: () => void): () => void {
  const ready = onAccountReady(refresh);
  const gone = onAccountGone(refresh);
  window.addEventListener(PROGRAM_CHANGED, refresh);
  window.addEventListener("storage", refresh);
  return () => { ready(); gone(); window.removeEventListener(PROGRAM_CHANGED, refresh); window.removeEventListener("storage", refresh); };
}

/** `saved` is the name its saved routine starts under; `exercises` is what the plan asks for, when it says. */
export type PlannedWorkout = { name: string; kind: SessionKind; minutes: number | null; saved?: string; exercises?: readonly string[] };

/** Its weeks are behind. It stays on Train until another replaces it, but it no longer speaks for the day: a week planned since then does. */
export const programOver = (doc: ProgramDoc, date: string): boolean => date >= shiftCalendarDay(doc.schedule.start, doc.weeks * 7);
const programDay = (doc: ProgramDoc, date: string): PlannedWorkout | null => {
  if (date < doc.schedule.start || programOver(doc, date)) return null;
  const weekday = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
  const day = doc.days.find((d) => d.weekday === weekday);
  return day ? { name: day.name, kind: day.kind, minutes: day.minutes, saved: routineNameForDay(doc.name, day.name), exercises: day.exercises } : null;
};
/** What the plan holds on that very date, never the next session standing in for it. */
export function workoutOn(program: ProgramDoc | null, planned: string | null, date: string): PlannedWorkout | null {
  if (program && !programOver(program, date)) return programDay(program, date);
  return planned === null ? null : { name: planned, kind: "lift", minutes: null };
}
export function workoutAfter(program: ProgramDoc | null, date: string): { name: string; date: string; when: string } | null {
  if (!program) return null;
  for (let n = 1; n <= 7; n++) {
    const next = shiftCalendarDay(date, n); const day = programDay(program, next);
    if (day) return { name: day.name, date: next, when: n === 1 ? "tomorrow" : `${n === 7 ? "next" : "on"} ${WEEKDAYS[new Date(`${next}T12:00:00Z`).getUTCDay()]}` };
  }
  return null;
}

export function activeProgramProgress(doc: ProgramDoc, todayIso: string): { week: number; dayIndex: number; todayDay: ProgramDayDoc } {
  const [startMs, todayMs] = [Date.parse(`${doc.schedule.start}T12:00:00Z`), Date.parse(`${todayIso}T12:00:00Z`)];
  const diffDays = Number.isFinite(startMs) && Number.isFinite(todayMs) ? Math.max(0, Math.floor((todayMs - startMs) / 86_400_000)) : 0;
  const week = Math.min(doc.weeks, Math.floor(diffDays / 7) + 1);
  const todayWeekday = Number.isFinite(todayMs) ? (new Date(todayMs).getUTCDay() + 6) % 7 : 0; // Mon=0..Sun=6
  // Today's day, else the next one. The days stand in the order they are done in, and that need not begin on a Monday.
  const wait = (d: ProgramDayDoc) => (d.weekday - todayWeekday + 7) % 7, todayDay = doc.days.reduce((next, d) => (wait(d) < wait(next) ? d : next));
  return { week, dayIndex: doc.days.indexOf(todayDay), todayDay };
}
/** The day the program holds on that very date, never another one standing in for it. */
export const programDayOn = (doc: ProgramDoc, date: string): ProgramDayDoc | null =>
  workoutOn(doc, null, date) && activeProgramProgress(doc, date).todayDay;
