// The program this phone holds: read, watched and asked what a date asks for. Saving one is program-client, building one program-builder;
// neither is imported here, so Today can name the day's session without them.
import { currentAccountOrNull, isAccountClosing, isCurrent, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { readAccountItem } from "@/lib/device/account-storage";
import { MONTHS, shiftCalendarDay, weekdayIndex, WEEKDAYS } from "@/lib/today/calendar";
import { parseDayExercises } from "@/lib/training/exercise-changes";
import { MAX_ROUTINE_NAME } from "@/lib/training/limits";
import { MAX_PLAN_WEEKS, originOf, parseMoves, PLAN_WEEKS, placeOf } from "@/lib/training/moves";
import type { ProgramDayDoc, ProgramDoc } from "@/lib/training/program-builder";
import type { Schedule } from "@/lib/training/schedule";
import type { SessionKind } from "@/lib/training/schema";

export const PROGRAM_DOC_KEY = "training-program";
export const PROGRAM_CHANGED = "jados:training-program";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function routineNameForDay(programName: string, dayName: string): string {
  const [head, tail] = [programName.trim(), dayName.trim()];
  const full = `${head} · ${tail}`;
  if (full.length <= MAX_ROUTINE_NAME) return full;
  const suffix = ` · ${tail}`;
  return `${head.slice(0, Math.max(1, MAX_ROUTINE_NAME - suffix.length)).trimEnd()}${suffix}`.slice(0, MAX_ROUTINE_NAME);
}

export const RACE_IDS = ["5k", "10k", "half", "marathon"] as const;
export type RaceId = (typeof RACE_IDS)[number];
/** One date of a race plan: which of the program's days it holds, and how far a run goes. */
export type RaceDate = { date: string; day: number; metres?: number };
/** `held`: the week that was made easier after one that was not run, and what it and the weeks behind it asked for before. */
export type ProgramRace = { id: RaceId; date: string; metres: number; dates: RaceDate[]; held?: { week: number; why?: "long" | "half"; before?: RaceDate[] } };
/** Always more than the four of a program that repeats, so a phone with an older release can't take a race plan for one: it reads none, and keeps
 *  the plan it had until it is updated. */
export const MIN_RACE_WEEKS = PLAN_WEEKS + 1;
const DATE = /^\d{4}-\d\d-\d\d$/, far = (v: unknown) => typeof v === "number" && v > 0 && v < 1e6;
function isRace(v: unknown, days: readonly { kind?: unknown }[]): v is ProgramRace {
  const all = (list: unknown) => Array.isArray(list) && list.length <= MAX_PLAN_WEEKS * 7 && list.every((d) => isObj(d) && DATE.test(String(d.date)) && Number.isInteger(d.day) && days[d.day as number] !== undefined
    && (days[d.day as number].kind === "run" ? far(d.metres) : d.metres === undefined));
  return isObj(v) && RACE_IDS.some((id) => id === v.id) && DATE.test(String(v.date)) && far(v.metres) && all(v.dates)
    && (v.held === undefined || (isObj(v.held) && Number.isInteger(v.held.week) && (v.held.before === undefined || all(v.held.before))));
}

export function parseProgramDoc(raw: string | null): ProgramDoc | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!isObj(v) || typeof v.id !== "string" || !v.id || typeof v.templateId !== "string" || typeof v.name !== "string" || !v.name.trim()) return null;
    if (!Array.isArray(v.days) || v.days.length === 0 || !isObj(v.schedule)) return null;
    if (typeof v.schedule.start !== "string" || ![2, 3, 4].includes(v.schedule.count as number) || !Array.isArray(v.schedule.weekdays)) return null;
    if (v.days.some((d) => !isObj(d) || typeof d.name !== "string" || !Array.isArray(d.exercises) || !isObj(d.guide))) return null;
    if (v.race === undefined ? v.weeks !== PLAN_WEEKS : !Number.isInteger(v.weeks) || (v.weeks as number) < MIN_RACE_WEEKS || (v.weeks as number) > MAX_PLAN_WEEKS || !isRace(v.race, v.days)) return null;
    const { moves, once, ...doc } = v, moved = parseMoves(moves, v.weeks as number), lists = parseDayExercises(once);
    return { ...doc, ...(moved.length ? { moves: moved } : {}), ...(lists.length ? { once: lists } : {}) } as ProgramDoc;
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

/** `metres`: how far, for a run that goes by distance. `saved` is the name its saved routine starts under; `exercises` is what the plan asks for, when it says. */
export type PlannedWorkout = { name: string; kind: SessionKind; minutes: number | null; metres?: number; saved?: string; exercises?: readonly string[] };

/** Its weeks are behind. It stays on Train until another replaces it, but it no longer speaks for the day: a week planned since then does. */
export const programOver = (doc: ProgramDoc, date: string): boolean => date >= shiftCalendarDay(doc.schedule.start, doc.weeks * 7);
const within = (doc: ProgramDoc, date: string) => date >= doc.schedule.start && !programOver(doc, date);
/** Tells one program from the next, whatever was moved or changed in it. */
export const planKey = (doc: ProgramDoc): string => `${doc.id} ${doc.createdAt} ${doc.schedule.start} ${doc.days.map((d) => d.weekday)}`;
/** The week that a program writes on the calendar when it starts. One planned by hand since then belongs to the person. */
export const isWeekOf = (doc: ProgramDoc, week: Schedule | null): boolean =>
  week?.start === doc.schedule.start && week.count === doc.schedule.count && week.name === doc.name.slice(0, 60);
const RACE_DAY = { name: "Race day", kind: "run", focus: "Start slower than feels right", routineId: null, minutes: null } as const;
function raceDayOn(days: readonly ProgramDayDoc[], race: ProgramRace, date: string): ProgramDayDoc | undefined {
  if (date === race.date) return { ...RACE_DAY, exercises: [], weekday: weekdayIndex(date), guide: { mode: "distance", metres: race.metres } };
  const at = race.dates.find((d) => d.date === date), day = at && days[at.day];
  return day && at.metres ? { ...day, guide: { mode: "distance", metres: at.metres } } : day;
}
/** The day of the program that its weekdays, or the dates of a race plan, give a date, before any move, with the exercises of that date. */
export function plannedDay(doc: ProgramDoc, date: string): ProgramDayDoc | null {
  const weekday = weekdayIndex(date);
  const day = !within(doc, date) ? undefined : doc.race ? raceDayOn(doc.days, doc.race, date) : doc.days.find((d) => d.weekday === weekday), own = doc.once?.find((o) => o.date === date);
  return day ? (own ? { ...day, exercises: own.exercises } : day) : null;
}
/** The day the program holds on that very date, never another one standing in for it. */
export function programDayOn(doc: ProgramDoc, date: string): ProgramDayDoc | null {
  const origin = originOf(doc.moves, date);
  return origin === null ? null : plannedDay(doc, origin);
}
const programDay = (doc: ProgramDoc, date: string): PlannedWorkout | null => {
  const day = programDayOn(doc, date);
  return day ? { name: day.name, kind: day.kind, minutes: day.minutes, saved: routineNameForDay(doc.name, day.name), exercises: day.exercises } : null;
};
/** What the plan holds on that very date, never the next session standing in for it. */
export function workoutOn(program: ProgramDoc | null, planned: string | null, date: string): PlannedWorkout | null {
  if (program && !programOver(program, date)) return programDay(program, date);
  return planned === null ? null : { name: planned, kind: "lift", minutes: null };
}
/** How many days ahead the next workout can be. Only moves and a race plan can leave more than a week between two. */
const reach = (doc: ProgramDoc) => doc.moves || doc.race ? doc.weeks * 7 : 7;
export function workoutAfter(program: ProgramDoc | null, date: string): { name: string; date: string; when: string } | null {
  if (!program) return null;
  for (let n = 1; n <= reach(program); n++) {
    const next = shiftCalendarDay(date, n); const day = programDay(program, next);
    if (day) return { name: day.name, date: next, when: n === 1 ? "tomorrow" : n > 7 ? `on ${MONTHS[Number(next.slice(5, 7)) - 1]} ${Number(next.slice(8))}` : `${n === 7 ? "next" : "on"} ${WEEKDAYS[weekdayIndex(next)]}` };
  }
  return null;
}

export function activeProgramProgress(doc: ProgramDoc, todayIso: string): { week: number; dayIndex: number; todayDay: ProgramDayDoc } {
  const [startMs, todayMs] = [Date.parse(`${doc.schedule.start}T12:00:00Z`), Date.parse(`${todayIso}T12:00:00Z`)];
  const diffDays = Number.isFinite(startMs) && Number.isFinite(todayMs) ? Math.max(0, Math.floor((todayMs - startMs) / 86_400_000)) : 0;
  const week = Math.min(doc.weeks, Math.floor(diffDays / 7) + 1);
  const todayWeekday = Number.isFinite(todayMs) ? weekdayIndex(todayIso) : 0;
  // Today's day, else the next one. The days stand in the order they are done in, and that need not begin on a Monday.
  const wait = (d: ProgramDayDoc) => (d.weekday - todayWeekday + 7) % 7;
  // In a race plan, or with a workout that was moved or changed for one date, the weekday says too little: the day is what stands today, or the next one that does.
  // It stops at the first one: a calendar asks this for every date of a plan.
  let own: ProgramDayDoc | null = null;
  if (doc.moves || doc.once || doc.race) for (let n = 0; n <= reach(doc) && !own; n++) own = programDayOn(doc, shiftCalendarDay(todayIso, n));
  const todayDay = own || doc.days.reduce((next, d) => (wait(d) < wait(next) ? d : next));
  return { week, dayIndex: doc.days.findIndex((d) => d.weekday === todayDay.weekday), todayDay };
}

/** The weekdays it trains on now. A day that was moved in both of the last two weeks was moved for good. */
export function weekdaysNow(doc: ProgramDoc): number[] {
  const last = Array.from({ length: 7 }, (_, n) => shiftCalendarDay(doc.schedule.start, (doc.weeks - 1) * 7 + n));
  const now = doc.schedule.weekdays.map((weekday) => {
    const own = last.find((date) => weekdayIndex(date) === weekday); if (!own) return weekday;
    const [a, b] = [own, shiftCalendarDay(own, -7)].map((date) => weekdayIndex(placeOf(doc.moves, date)));
    return a === b ? a : weekday;
  });
  return new Set(now).size === now.length ? now.sort((a, b) => a - b) : [...doc.schedule.weekdays];
}
