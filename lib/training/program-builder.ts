/**
 * Deterministic 3-step AI Program Builder logic (Blueprint §2.5).
 * Zero network calls, zero model prescriptions, zero storage writes.
 * Maps goal × level × days × equipment × length to a curated template, rotates movements
 * deterministically by level, and formats guide figures shown separately as "Program guide".
 */
import { MAX_EXERCISES, MAX_ROUTINE_NAME } from "@/lib/training/routines-client";
import type { Schedule, ScheduleCount } from "@/lib/training/schedule";
import { exerciseKey } from "@/lib/training/shared";
import { generateProgram, swapExercise, type Equipment, type StrengthProgram } from "@/lib/training/strength-program";
import {
  programTemplateById, programTemplateForGoal,
  type DayGuide, type ProgramGoal, type ProgramLevel, type ProgramTemplate, type ProgramTemplateId,
} from "@/lib/training/program-library";

export type SessionLengthMinutes = 25 | 35 | 45;

export type ProgramDayDoc = {
  name: string;
  kind: "lift" | "run";
  focus: string;
  routineId: string | null;
  exercises: string[];
  guide: DayGuide;
  minutes: number;
  /** Weekday index: 0 = Mon … 6 = Sun. */
  weekday: number;
};

export type ProgramDoc = {
  id: string;
  templateId: ProgramTemplateId;
  name: string;
  goal: ProgramGoal;
  level: ProgramLevel;
  equipment: Equipment;
  weeks: 4;
  minutesPerSession: number;
  progressionNote: string;
  days: ProgramDayDoc[];
  schedule: { count: ScheduleCount; start: string; weekdays: number[] };
  sourceTitle?: string;
  createdAt: string;
};

export type BuilderAnswers = {
  goal: ProgramGoal;
  level: ProgramLevel;
  days: ScheduleCount;
  equipment: Equipment;
  lengthMinutes: SessionLengthMinutes;
  weekdays?: number[];
  sourceTitle?: string;
};

export type BuilderContext = {
  today: string;
  sessionsLast28Days: number;
  activeProgram: ProgramDoc | null;
  legacyStrength: StrengthProgram | null;
  schedule: Schedule | null;
  healthConnected: boolean;
};

export const WEEKDAY_LABELS = ["M", "T", "W", "T", "F", "S", "S"] as const;
export const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const DEFAULT_WEEKDAYS: Record<ScheduleCount, readonly number[]> = {
  2: [0, 3], // Mon, Thu
  3: [0, 2, 4], // Mon, Wed, Fri
  4: [0, 1, 3, 5], // Mon, Tue, Thu, Sat
};

export function defaultWeekdaysForCount(count: ScheduleCount): number[] {
  return [...DEFAULT_WEEKDAYS[count]];
}

/** Deterministic RFC-4122-shaped v4 UUID from a seed string so retries and tests stay reproducible. */
export function deterministicUuid(seed: string): string {
  const parts: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    let h = (2166136261 ^ (i * 0x9e3779b1)) >>> 0;
    for (let j = 0; j < seed.length; j += 1) {
      h ^= seed.charCodeAt(j);
      h = Math.imul(h, 16777619) >>> 0;
    }
    parts.push(h);
  }
  const hex = parts.map((n) => n.toString(16).padStart(8, "0")).join("");
  const variant = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

/** Infer level from 28-day completed session count (Blueprint §2.5). */
export function inferLevelFromSessions(sessionsLast28Days: number): ProgramLevel {
  if (sessionsLast28Days >= 8) return "regular";
  if (sessionsLast28Days >= 1) return "some";
  return "new";
}

/** Prefill 3-step survey answers from account history, active program, and schedule. */
export function prefillAnswers(context: BuilderContext, sourceTitle?: string): BuilderAnswers {
  const goal: ProgramGoal = context.activeProgram?.goal ?? inferGoalFromTitle(sourceTitle) ?? "strength";
  const level: ProgramLevel = context.activeProgram?.level ?? inferLevelFromSessions(context.sessionsLast28Days);
  const days: ScheduleCount = context.activeProgram?.schedule.count
    ?? context.schedule?.count
    ?? context.legacyStrength?.count
    ?? 3;
  const equipment: Equipment = context.activeProgram?.equipment
    ?? context.legacyStrength?.equipment
    ?? "dumbbells";
  const lengthMinutes: SessionLengthMinutes = goal === "express" || goal === "mobility"
    ? 25
    : context.activeProgram?.minutesPerSession === 25 || context.activeProgram?.minutesPerSession === 45
      ? context.activeProgram.minutesPerSession
      : 35;

  return {
    goal,
    level,
    days,
    equipment,
    lengthMinutes,
    weekdays: context.activeProgram?.schedule.weekdays.length === days
      ? [...context.activeProgram.schedule.weekdays]
      : defaultWeekdaysForCount(days),
    ...(sourceTitle ? { sourceTitle } : {}),
  };
}

function inferGoalFromTitle(sourceTitle?: string): ProgramGoal | null {
  if (!sourceTitle) return null;
  const lower = sourceTitle.toLowerCase();
  if (/\b(run|hill|tempo|5k|10k|marathon|hybrid)\b/.test(lower)) return "hybrid";
  if (/\b(mobil|stretch|recover|yoga|flow)\b/.test(lower)) return "mobility";
  if (/\b(express|quick|20|25|circuit|hiit)\b/.test(lower)) return "express";
  if (/\b(hypertrophy|muscle|upper|lower|split|pump)\b/.test(lower)) return "muscle";
  return null;
}

/** Transparent "Using: ..." checklist of what the builder read on this device. */
export function contextChecklist(context: BuilderContext): string[] {
  const items: string[] = [];
  if (context.sessionsLast28Days === 0) {
    items.push("No sessions logged in the last 4 weeks");
  } else {
    items.push(`${context.sessionsLast28Days} ${context.sessionsLast28Days === 1 ? "session" : "sessions"} in the last 4 weeks`);
  }
  if (context.schedule) {
    items.push(`${context.schedule.count}-day schedule on this device`);
  } else if (context.activeProgram) {
    items.push(`Current program: ${context.activeProgram.name}`);
  } else if (context.legacyStrength) {
    items.push(`Equipment from saved plan: ${context.legacyStrength.equipment}`);
  }
  if (context.healthConnected) {
    items.push("Apple Health connected");
  }
  return items;
}

function scaleGuide(base: DayGuide, level: ProgramLevel, lengthMinutes: SessionLengthMinutes): DayGuide {
  if (base.mode === "interval") {
    if (base.workSeconds >= 600) {
      const workSeconds = lengthMinutes === 25 ? 1200 : lengthMinutes === 45 ? 2400 : base.workSeconds;
      return { ...base, workSeconds };
    }
    const rounds = base.holdOnly
      ? level === "regular" && lengthMinutes >= 35 ? 3 : 2
      : lengthMinutes === 45 ? 4 : level === "new" ? 2 : 3;
    const workSeconds = base.holdOnly
      ? base.workSeconds
      : level === "new" ? 35 : level === "regular" ? 45 : base.workSeconds;
    const restSeconds = base.holdOnly
      ? base.restSeconds
      : level === "new" ? 25 : level === "regular" ? 15 : base.restSeconds;
    return { ...base, rounds, workSeconds, restSeconds };
  }
  const sets = lengthMinutes === 25
    ? Math.max(2, base.sets - 1)
    : lengthMinutes === 45 && level !== "new"
      ? Math.min(4, base.sets + 1)
      : level === "new"
        ? Math.min(3, base.sets)
        : base.sets;
  const rpe = level === "new" ? "RPE 6" : level === "regular" ? "RPE 7–8" : "RPE 6–7";
  const restSeconds = lengthMinutes === 25 ? Math.min(base.restSeconds, 60) : base.restSeconds;
  return { ...base, sets, restSeconds, rpe };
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
  if (requested && requested.length === count) {
    const unique = [...new Set(requested.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
    if (unique.length === count) return unique;
  }
  return defaultWeekdaysForCount(count);
}

/** Rotate strength-foundation movements by level using `swapExercise` for deterministic variety. */
function rotatedStrengthDay(
  count: ScheduleCount,
  equipment: Equipment,
  level: ProgramLevel,
  dayIndex: number,
): string[] {
  let plan = generateProgram(count, equipment);
  const steps = level === "regular" ? 2 : level === "some" ? 1 : 0;
  for (let s = 0; s < steps; s += 1) {
    plan = swapExercise(plan, dayIndex, (dayIndex + s) % 4);
  }
  return plan.days[dayIndex]?.exercises ?? [];
}

/** Build a complete deterministic ProgramDoc from survey answers + today's ISO date. */
export function buildProgram(
  answers: BuilderAnswers,
  context: { today: string; createdAt?: string },
): ProgramDoc {
  const template: ProgramTemplate = programTemplateForGoal(answers.goal);
  const effectiveEquipment: Equipment = template.equipment.includes(answers.equipment)
    ? answers.equipment
    : template.defaultEquipment;
  const weekdays = normalizeWeekdays(answers.days, answers.weekdays);
  const exerciseCap = answers.lengthMinutes === 25 ? 4 : answers.lengthMinutes === 45 ? 6 : 5;

  const selectedDays = template.days.slice(0, answers.days);
  const days: ProgramDayDoc[] = selectedDays.map((day, index) => {
    const rawExercises = template.id === "strength-foundation"
      ? rotatedStrengthDay(answers.days, effectiveEquipment, answers.level, index)
      : day.exercisesByEquipment[effectiveEquipment];
    const exercises = dedupeExercises(rawExercises, exerciseCap);
    const guide = scaleGuide(day.guide, answers.level, answers.lengthMinutes);
    const routineId = day.kind === "lift"
      ? deterministicUuid(`routine:${template.id}:${effectiveEquipment}:${answers.level}:${index}`)
      : null;
    const minutes = day.kind === "run" && guide.mode === "interval" && guide.workSeconds >= 600
      ? Math.round(guide.workSeconds / 60)
      : answers.lengthMinutes;

    return {
      name: day.name,
      kind: day.kind,
      focus: day.focus,
      routineId,
      exercises,
      guide,
      minutes,
      weekday: weekdays[index],
    };
  });

  const programName = template.name.slice(0, MAX_ROUTINE_NAME);
  const id = deterministicUuid(`program:${template.id}:${effectiveEquipment}:${answers.level}:${answers.days}:${answers.lengthMinutes}`);

  return {
    id,
    templateId: template.id,
    name: programName,
    goal: answers.goal,
    level: answers.level,
    equipment: effectiveEquipment,
    weeks: 4,
    minutesPerSession: answers.lengthMinutes,
    progressionNote: template.progressionNote,
    days,
    schedule: {
      count: answers.days,
      start: context.today,
      weekdays,
    },
    ...(answers.sourceTitle ? { sourceTitle: answers.sourceTitle } : {}),
    createdAt: context.createdAt ?? `${context.today}T00:00:00.000Z`,
  };
}

/** Build a ProgramDoc directly from a curated library template (for ProgramSheet "Start this program"). */
export function buildProgramFromTemplate(
  templateId: ProgramTemplateId,
  options: { today: string; equipment?: Equipment; days?: ScheduleCount; level?: ProgramLevel },
): ProgramDoc {
  const template = programTemplateById(templateId);
  const days = options.days ?? template.defaultDays;
  const equipment = options.equipment && template.equipment.includes(options.equipment)
    ? options.equipment
    : template.defaultEquipment;
  const lengthMinutes: SessionLengthMinutes = template.id === "express-25" || template.id === "mobility-recovery"
    ? 25
    : template.id === "hypertrophy-split"
      ? 45
      : 35;
  return buildProgram(
    {
      goal: template.goal,
      level: options.level ?? "some",
      days,
      equipment,
      lengthMinutes,
    },
    { today: options.today },
  );
}

/** Rebuild a draft ProgramDoc when the user changes day count (2/3/4) on the Review card. */
export function setProgramDayCount(doc: ProgramDoc, count: ScheduleCount): ProgramDoc {
  if (doc.schedule.count === count) return doc;
  const lengthMinutes: SessionLengthMinutes = doc.minutesPerSession === 25 || doc.minutesPerSession === 45
    ? doc.minutesPerSession
    : 35;
  return buildProgram(
    {
      goal: doc.goal,
      level: doc.level,
      days: count,
      equipment: doc.equipment,
      lengthMinutes,
      sourceTitle: doc.sourceTitle,
    },
    { today: doc.schedule.start, createdAt: doc.createdAt },
  );
}

/**
 * Toggle a weekday pill (0=Mon..6=Sun) on the Review card while keeping the total day count fixed:
 * clicking an inactive day moves the last day (or nearest day) onto that slot.
 */
export function toggleProgramWeekday(doc: ProgramDoc, weekday: number): ProgramDoc {
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) return doc;
  const current = doc.schedule.weekdays;
  let nextWeekdays: number[];
  if (current.includes(weekday)) {
    // Move this day to the next free weekday so the total count stays constant.
    let candidate = (weekday + 1) % 7;
    while (current.includes(candidate) && candidate !== weekday) {
      candidate = (candidate + 1) % 7;
    }
    if (candidate === weekday) return doc;
    nextWeekdays = [...current.filter((d) => d !== weekday), candidate].sort((a, b) => a - b);
  } else {
    // Replace the last weekday with the tapped weekday.
    nextWeekdays = [...current.slice(0, -1), weekday].sort((a, b) => a - b);
  }
  return {
    ...doc,
    schedule: { ...doc.schedule, weekdays: nextWeekdays },
    days: doc.days.map((day, index) => ({ ...day, weekday: nextWeekdays[index] ?? day.weekday })),
  };
}

/** Build a routine name that always stays within `MAX_ROUTINE_NAME` (60 chars). */
export function routineNameForDay(programName: string, dayName: string): string {
  const full = `${programName.trim()} · ${dayName.trim()}`;
  if (full.length <= MAX_ROUTINE_NAME) return full;
  const suffix = ` · ${dayName.trim()}`;
  const headMax = Math.max(1, MAX_ROUTINE_NAME - suffix.length);
  return `${programName.trim().slice(0, headMax).trimEnd()}${suffix}`.slice(0, MAX_ROUTINE_NAME);
}
