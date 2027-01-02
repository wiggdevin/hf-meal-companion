// Deterministic 3-step program builder: maps goal/level/days/equipment/length to a curated template.
import { weekdayIndex } from "@/lib/today/calendar";
import { activeProgramProgress, programOver, weekdaysNow, type ProgramRace } from "@/lib/training/active-program";
import type { DayExercises } from "@/lib/training/exercise-changes";
import { MAX_EXERCISES, MAX_ROUTINE_NAME } from "@/lib/training/limits";
import type { WorkoutMove } from "@/lib/training/moves";
import type { Schedule, ScheduleCount } from "@/lib/training/schedule";
import { exerciseKey } from "@/lib/training/shared";
import { generateProgram, swapExercise, type Equipment, type StrengthProgram } from "@/lib/training/strength-program";
import { equipmentFor, programTemplateById, programTemplateForGoal, type DayGuide, type ProgramGoal, type ProgramLevel,
  type ProgramTemplateId } from "@/lib/training/program-library";

export type SessionLengthMinutes = 25 | 35 | 45;
export type ProgramDayDoc = { name: string; kind: "lift" | "run"; focus: string; routineId: string | null; exercises: string[]; guide: DayGuide; /** Null for a run that goes by distance. */ minutes: number | null; weekday: number };
export type ProgramDoc = {
  id: string; templateId: ProgramTemplateId | "race"; name: string; goal: ProgramGoal; level: ProgramLevel; equipment: Equipment;
  /** Four that repeat `days`, or those of the race plan. */ weeks: number; minutesPerSession: number; progressionNote: string; days: ProgramDayDoc[];
  schedule: { count: ScheduleCount; start: string; weekdays: number[] }; moves?: WorkoutMove[]; once?: DayExercises[]; race?: ProgramRace; sourceTitle?: string; origin?: "health-routine"; createdAt: string;
};
export type BuilderAnswers = { goal: ProgramGoal; level: ProgramLevel; days: ScheduleCount; equipment: Equipment; lengthMinutes: SessionLengthMinutes; weekdays?: number[]; sourceTitle?: string };
export type BuilderContext = { today: string; sessionsLast28Days: number | null; activeProgram: ProgramDoc | null; legacyStrength: StrengthProgram | null; schedule: Schedule | null; healthConnected: boolean };

export const WEEKDAY_LABELS = ["M", "T", "W", "T", "F", "S", "S"] as const;
export const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const DEFAULT_WEEKDAYS: Record<ScheduleCount, readonly number[]> = { 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 5] };
const toLength = (m?: number): SessionLengthMinutes => (m === 25 || m === 45 ? m : 35);

export function defaultWeekdaysForCount(count: ScheduleCount): number[] { return [...DEFAULT_WEEKDAYS[count]]; }

/** Deterministic RFC-4122-shaped v4 UUID from a seed string. */
export function deterministicUuid(seed: string): string {
  const parts = Array.from({ length: 4 }, (_, i) => {
    let h = (2166136261 ^ (i * 0x9e3779b1)) >>> 0;
    for (let j = 0; j < seed.length; j += 1) { h ^= seed.charCodeAt(j); h = Math.imul(h, 16777619) >>> 0; }
    return h.toString(16).padStart(8, "0");
  }).join("");
  const variant = ((parseInt(parts.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, "0");
  return `${parts.slice(0, 8)}-${parts.slice(8, 12)}-4${parts.slice(13, 16)}-${variant}${parts.slice(18, 20)}-${parts.slice(20, 32)}`;
}

export const inferLevelFromSessions = (n: number): ProgramLevel => (n >= 8 ? "regular" : n >= 1 ? "some" : "new");

function inferGoalFromTitle(sourceTitle?: string): ProgramGoal | null {
  if (!sourceTitle) return null;
  const lower = sourceTitle.toLowerCase();
  if (/\b(run|hill|tempo|5k|10k|marathon|hybrid)\b/.test(lower)) return "hybrid";
  if (/\b(mobil|stretch|recover|yoga|flow)\b/.test(lower)) return "mobility";
  if (/\b(express|quick|20|25|circuit|hiit)\b/.test(lower)) return "express";
  if (/\b(hypertrophy|muscle|upper|lower|split|pump)\b/.test(lower)) return "muscle";
  return null;
}

export function prefillAnswers(context: BuilderContext, sourceTitle?: string): BuilderAnswers {
  const goal: ProgramGoal = context.activeProgram?.goal ?? inferGoalFromTitle(sourceTitle) ?? "strength";
  const level: ProgramLevel = context.activeProgram?.level ?? inferLevelFromSessions(context.sessionsLast28Days ?? 0);
  const days: ScheduleCount = context.activeProgram?.schedule.count ?? context.schedule?.count ?? context.legacyStrength?.count ?? 3;
  const equipment: Equipment = context.activeProgram?.equipment ?? context.legacyStrength?.equipment ?? "dumbbells";
  const lengthMinutes: SessionLengthMinutes = goal === "express" || goal === "mobility" ? 25 : toLength(context.activeProgram?.minutesPerSession);
  return {
    goal, level, days, equipment, lengthMinutes,
    weekdays: context.activeProgram?.schedule.weekdays.length === days ? weekdaysNow(context.activeProgram) : defaultWeekdaysForCount(days),
    ...(sourceTitle ? { sourceTitle } : {}),
  };
}

export function contextChecklist(context: BuilderContext): string[] {
  const items = context.sessionsLast28Days === null ? [] : [context.sessionsLast28Days === 0
    ? "No sessions logged in the last 4 weeks"
    : `${context.sessionsLast28Days} ${context.sessionsLast28Days === 1 ? "session" : "sessions"} in the last 4 weeks`];
  if (context.schedule) items.push(`${context.schedule.count}-day schedule on this device`);
  else if (context.activeProgram) items.push(`Current program: ${context.activeProgram.name}`);
  else if (context.legacyStrength) items.push(`Equipment from saved plan: ${context.legacyStrength.equipment}`);
  if (context.healthConnected) items.push("Apple Health connected");
  return items;
}

function scaleGuide(base: DayGuide, level: ProgramLevel, lengthMinutes: SessionLengthMinutes): DayGuide {
  if (base.mode === "distance") return base;
  if (base.mode === "interval") {
    if (base.workSeconds >= 600) {
      return { ...base, workSeconds: lengthMinutes === 25 ? 1200 : lengthMinutes === 45 ? 2400 : base.workSeconds };
    }
    const rounds = base.holdOnly ? (level === "regular" && lengthMinutes >= 35 ? 3 : 2) : (lengthMinutes === 45 ? 4 : level === "new" ? 2 : 3);
    const workSeconds = base.holdOnly ? base.workSeconds : (level === "new" ? 35 : level === "regular" ? 45 : base.workSeconds);
    const restSeconds = base.holdOnly ? base.restSeconds : (level === "new" ? 25 : level === "regular" ? 15 : base.restSeconds);
    return { ...base, rounds, workSeconds, restSeconds };
  }
  const sets = lengthMinutes === 25 ? Math.max(2, base.sets - 1) : lengthMinutes === 45 && level !== "new" ? Math.min(4, base.sets + 1) : level === "new" ? Math.min(3, base.sets) : base.sets;
  const rpe = level === "new" ? "RPE 6" : level === "regular" ? "RPE 7–8" : "RPE 6–7";
  return { ...base, sets, restSeconds: lengthMinutes === 25 ? Math.min(base.restSeconds, 60) : base.restSeconds, rpe };
}

function dedupeExercises(exercises: readonly string[], limit: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of exercises) {
    const clean = raw.trim();
    const key = exerciseKey(clean);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= Math.min(limit, MAX_EXERCISES)) break;
  }
  return out;
}

function normalizeWeekdays(count: ScheduleCount, requested?: number[]): number[] {
  if (requested?.length === count) {
    const unique = [...new Set(requested.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
    if (unique.length === count) return unique;
  }
  return defaultWeekdaysForCount(count);
}

function rotatedStrengthDay(count: ScheduleCount, equipment: Equipment, level: ProgramLevel, dayIndex: number): string[] {
  let plan = generateProgram(count, equipment);
  const steps = level === "regular" ? 2 : level === "some" ? 1 : 0;
  for (let s = 0; s < steps; s += 1) plan = swapExercise(plan, dayIndex, (dayIndex + s) % 4);
  return plan.days[dayIndex]?.exercises ?? [];
}

/** The weekday of each workout. The first training day from the start on gets the first workout, also when that is a Thursday, or `first`. */
const dealt = (weekdays: readonly number[], start: string, first = 0): number[] => {
  const turn = (d: number) => (d - weekdayIndex(start) + 7) % 7, on = [...weekdays].sort((a, b) => turn(a) - turn(b)); return on.map((_, i) => on[(i - first + on.length) % on.length]);
};
/** The same program with other days or equipment goes on with the workout that is next in it. */
const nextOf = (held: ProgramDoc | null | undefined, id: ProgramDoc["templateId"], count: number, date: string): number => {
  const at = held && held.templateId === id && !programOver(held, date) ? activeProgramProgress(held, date).dayIndex : 0; return at < count ? at : 0;
};
export function buildProgram(answers: BuilderAnswers, context: { today: string; createdAt?: string; /** The one that this replaces. */ held?: ProgramDoc | null }): ProgramDoc {
  const template = programTemplateForGoal(answers.goal);
  const equipment = equipmentFor(template, answers.equipment);
  const weekdays = normalizeWeekdays(answers.days, answers.weekdays);
  const on = dealt(weekdays, context.today, nextOf(context.held, template.id, answers.days, context.today)), cap = answers.lengthMinutes === 25 ? 4 : answers.lengthMinutes === 45 ? 6 : 5;
  const days: ProgramDayDoc[] = template.days.slice(0, answers.days).map((day, index) => {
    // In a gym the big lifts are the program, so they stay at every level.
    const raw = template.id === "strength-foundation" && equipment !== "gym" ? rotatedStrengthDay(answers.days, equipment, answers.level, index) : day.exercisesByEquipment[equipment];
    const guide = scaleGuide(day.guide, answers.level, answers.lengthMinutes);
    return {
      name: day.name, kind: day.kind, focus: day.focus,
      routineId: day.kind === "lift" ? deterministicUuid(`routine:${template.id}:${equipment}:${answers.level}:${index}`) : null,
      exercises: dedupeExercises(raw, cap), guide,
      minutes: day.kind === "run" && guide.mode === "interval" && guide.workSeconds >= 600 ? Math.round(guide.workSeconds / 60) : answers.lengthMinutes,
      weekday: on[index],
    };
  });
  return {
    id: deterministicUuid(`program:${template.id}:${equipment}:${answers.level}:${answers.days}:${answers.lengthMinutes}`),
    templateId: template.id, name: template.name.slice(0, MAX_ROUTINE_NAME), goal: answers.goal, level: answers.level,
    equipment, weeks: 4, minutesPerSession: answers.lengthMinutes, progressionNote: template.progressionNote, days,
    schedule: { count: answers.days, start: context.today, weekdays },
    ...(answers.sourceTitle ? { sourceTitle: answers.sourceTitle } : {}),
    createdAt: context.createdAt ?? `${context.today}T00:00:00.000Z`,
  };
}

export function buildProgramFromTemplate(templateId: ProgramTemplateId, options: { today: string; equipment?: Equipment; days?: ScheduleCount; weekdays?: number[]; level?: ProgramLevel; /** Else what suits the program. */ lengthMinutes?: number; /** The one that this replaces. */ held?: ProgramDoc | null }): ProgramDoc {
  const template = programTemplateById(templateId);
  const equipment = equipmentFor(template, options.equipment);
  const lengthMinutes: SessionLengthMinutes = options.lengthMinutes !== undefined ? toLength(options.lengthMinutes) : template.id === "express-25" || template.id === "mobility-recovery" ? 25 : template.id === "hypertrophy-split" ? 45 : 35;
  return buildProgram({ goal: template.goal, level: options.level ?? "some", days: options.days ?? template.defaultDays, weekdays: options.weekdays, equipment, lengthMinutes }, { held: options.held, today: options.today });
}

export function setProgramDayCount(doc: ProgramDoc, count: ScheduleCount): ProgramDoc {
  if (doc.schedule.count === count) return doc;
  return buildProgram(
    { goal: doc.goal, level: doc.level, days: count, equipment: doc.equipment, lengthMinutes: toLength(doc.minutesPerSession), sourceTitle: doc.sourceTitle },
    { today: doc.schedule.start, createdAt: doc.createdAt, held: doc },
  );
}

/** Toggle a weekday pill (0=Mon..6=Sun) while keeping the total day count constant. */
export function toggleProgramWeekday(doc: ProgramDoc, weekday: number): ProgramDoc {
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return doc;
  const current = doc.schedule.weekdays;
  let nextWeekdays: number[];
  if (current.includes(weekday)) {
    let candidate = (weekday + 1) % 7;
    while (current.includes(candidate) && candidate !== weekday) candidate = (candidate + 1) % 7;
    if (candidate === weekday) return doc;
    nextWeekdays = [...current.filter((d) => d !== weekday), candidate].sort((a, b) => a - b);
  } else {
    nextWeekdays = [...current.slice(0, -1), weekday].sort((a, b) => a - b);
  }
  const on = dealt(nextWeekdays, doc.schedule.start, nextOf(doc, doc.templateId, nextWeekdays.length, doc.schedule.start));
  return { ...doc, schedule: { ...doc.schedule, weekdays: nextWeekdays }, days: doc.days.map((d, i) => ({ ...d, weekday: on[i] ?? d.weekday })) };
}
