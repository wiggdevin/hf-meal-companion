/**
 * Account-scoped persistence and idempotent commit/undo orchestration for active Training Programs
 * (Blueprint §2.5).
 *
 * Commit order:
 * 1. `saveRoutine` for each lift day (reusing the deterministic `routineId` on the doc, so retries
 *    never duplicate routines).
 * 2. Write the 4-week schedule (`SCHEDULE_KEY`) through account-scoped device storage.
 * 3. Write the active `ProgramDoc` (`training-program`) LAST so a half-saved program never shows
 *    as active.
 */
import {
  currentAccountOrNull, isAccountClosing, isCurrent, onAccountGone, onAccountReady,
  type AccountHandle,
} from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { readRoutines, saveRoutine, type Routine } from "@/lib/training/routines-client";
import { SCHEDULE_CHANGED, SCHEDULE_KEY } from "@/lib/training/schedule";
import { routineNameForDay, type ProgramDayDoc, type ProgramDoc } from "@/lib/training/program-builder";

export const PROGRAM_DOC_KEY = "training-program";
export const PROGRAM_CHANGED = "jados:training-program";

export type ProgramUndoReceipt = {
  previousProgramRaw: string | null;
  previousScheduleRaw: string | null;
  replacedRoutines: { before: Routine; afterRev: number }[];
  createdRoutineIds: string[];
};

export type ProgramCommitResult =
  | {
      state: "committed";
      doc: ProgramDoc;
      savedCount: number;
      totalRoutines: number;
      receipt: ProgramUndoReceipt;
    }
  | {
      state: "partial";
      savedCount: number;
      totalRoutines: number;
      completedIds: string[];
      failedReason: "offline" | "conflict" | "failed" | "storage";
      message: string;
    };

export type ProgramUndoResult = {
  ok: boolean;
  message: string;
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function parseProgramDoc(raw: string | null): ProgramDoc | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!isObject(v)) return null;
    if (
      typeof v.id !== "string" || v.id === "" ||
      typeof v.templateId !== "string" ||
      typeof v.name !== "string" || v.name.trim() === "" ||
      v.weeks !== 4 ||
      !Array.isArray(v.days) || v.days.length === 0 ||
      !isObject(v.schedule) ||
      typeof v.schedule.start !== "string" ||
      ![2, 3, 4].includes(v.schedule.count as number) ||
      !Array.isArray(v.schedule.weekdays)
    ) {
      return null;
    }
    for (const d of v.days) {
      if (!isObject(d) || typeof d.name !== "string" || !Array.isArray(d.exercises) || !isObject(d.guide)) {
        return null;
      }
    }
    return v as ProgramDoc;
  } catch {
    return null;
  }
}

export function readActiveProgram(h: AccountHandle): ProgramDoc | null {
  if (!isCurrent(h) || isAccountClosing()) return null;
  return parseProgramDoc(readAccountItem(h, PROGRAM_DOC_KEY));
}

export function storedActiveProgram(): string | null {
  const owner = currentAccountOrNull();
  return owner && !isAccountClosing() ? readAccountItem(owner, PROGRAM_DOC_KEY) : null;
}

export function subscribeActiveProgram(refresh: () => void): () => void {
  const ready = onAccountReady(refresh);
  const gone = onAccountGone(refresh);
  window.addEventListener(PROGRAM_CHANGED, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    ready();
    gone();
    window.removeEventListener(PROGRAM_CHANGED, refresh);
    window.removeEventListener("storage", refresh);
  };
}

function sameExercises(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item, i) => item.trim() === b[i].trim());
}

/**
 * Commit `doc` to the account:
 * 1) Save each lift day as a routine (CAS with `baseRev`, idempotent on retry)
 * 2) Save the 4-week schedule on this device
 * 3) Save `training-program` last so partial commits never appear active.
 */
export async function commitProgram(
  h: AccountHandle,
  doc: ProgramDoc,
  deps: {
    readRoutinesImpl?: typeof readRoutines;
    saveRoutineImpl?: typeof saveRoutine;
  } = {},
): Promise<ProgramCommitResult> {
  const readFn = deps.readRoutinesImpl ?? readRoutines;
  const saveFn = deps.saveRoutineImpl ?? saveRoutine;
  const liftDays = doc.days.filter((d): d is ProgramDayDoc & { routineId: string } =>
    d.kind === "lift" && typeof d.routineId === "string" && d.routineId !== "",
  );
  const totalRoutines = liftDays.length;

  if (!isCurrent(h) || isAccountClosing()) {
    return {
      state: "partial",
      savedCount: 0,
      totalRoutines,
      completedIds: [],
      failedReason: "failed",
      message: `0 of ${totalRoutines} days saved, retry`,
    };
  }

  const previousProgramRaw = readAccountItem(h, PROGRAM_DOC_KEY);
  const previousScheduleRaw = readAccountItem(h, SCHEDULE_KEY);

  let existingRoutines: Routine[] = [];
  if (totalRoutines > 0) {
    const read = await readFn(h);
    if (read.state !== "read") {
      return {
        state: "partial",
        savedCount: 0,
        totalRoutines,
        completedIds: [],
        failedReason: read.state,
        message: read.state === "offline"
          ? `0 of ${totalRoutines} days saved — reconnect and retry`
          : `0 of ${totalRoutines} days saved, retry`,
      };
    }
    existingRoutines = read.routines;
  }

  const byId = new Map(existingRoutines.map((r) => [r.id, r]));
  const completedIds: string[] = [];
  const replacedRoutines: { before: Routine; afterRev: number }[] = [];
  const createdRoutineIds: string[] = [];

  for (const day of liftDays) {
    const name = routineNameForDay(doc.name, day.name);
    const existing = byId.get(day.routineId);
    if (existing && existing.name.trim() === name.trim() && sameExercises(existing.exercises, day.exercises)) {
      completedIds.push(day.routineId);
      continue;
    }
    const baseRev = existing?.rev ?? 0;
    const saved = await saveFn(h, {
      id: day.routineId,
      baseRev,
      name,
      exercises: day.exercises,
    });
    if (saved.state !== "saved") {
      return {
        state: "partial",
        savedCount: completedIds.length,
        totalRoutines,
        completedIds,
        failedReason: saved.state,
        message: `${completedIds.length} of ${totalRoutines} days saved, retry`,
      };
    }
    completedIds.push(day.routineId);
    if (existing) {
      replacedRoutines.push({ before: existing, afterRev: saved.routine.rev });
    } else {
      createdRoutineIds.push(saved.routine.id);
    }
  }

  // Write schedule, then program doc LAST.
  const schedulePayload = JSON.stringify({
    start: doc.schedule.start,
    count: doc.schedule.count,
    name: doc.name.slice(0, 60),
  });
  const wroteSchedule = writeAccountItem(h, SCHEDULE_KEY, schedulePayload);
  if (!wroteSchedule) {
    return {
      state: "partial",
      savedCount: completedIds.length,
      totalRoutines,
      completedIds,
      failedReason: "storage",
      message: "Could not save schedule on this device, retry",
    };
  }
  const wroteProgram = writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc));
  if (!wroteProgram) {
    // Roll back schedule so partial device state never sticks.
    if (previousScheduleRaw === null) removeAccountItem(h, SCHEDULE_KEY);
    else writeAccountItem(h, SCHEDULE_KEY, previousScheduleRaw);
    return {
      state: "partial",
      savedCount: completedIds.length,
      totalRoutines,
      completedIds,
      failedReason: "storage",
      message: "Could not save program on this device, retry",
    };
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(SCHEDULE_CHANGED));
    window.dispatchEvent(new Event(PROGRAM_CHANGED));
  }

  return {
    state: "committed",
    doc,
    savedCount: completedIds.length,
    totalRoutines,
    receipt: {
      previousProgramRaw,
      previousScheduleRaw,
      replacedRoutines,
      createdRoutineIds,
    },
  };
}

/**
 * Undo a committed program: restores previous schedule & program doc on this device, restores any
 * replaced routines to their old exercises (new CAS rev), and clearly reports created routines that
 * stay in Routines (since `training_routines` has no delete grant).
 */
export async function undoProgramCommit(
  h: AccountHandle,
  receipt: ProgramUndoReceipt,
  deps: { saveRoutineImpl?: typeof saveRoutine } = {},
): Promise<ProgramUndoResult> {
  if (!isCurrent(h) || isAccountClosing()) {
    return { ok: false, message: "Signed out — nothing was changed." };
  }
  const saveFn = deps.saveRoutineImpl ?? saveRoutine;

  if (receipt.previousScheduleRaw === null) removeAccountItem(h, SCHEDULE_KEY);
  else writeAccountItem(h, SCHEDULE_KEY, receipt.previousScheduleRaw);

  if (receipt.previousProgramRaw === null) removeAccountItem(h, PROGRAM_DOC_KEY);
  else writeAccountItem(h, PROGRAM_DOC_KEY, receipt.previousProgramRaw);

  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(SCHEDULE_CHANGED));
    window.dispatchEvent(new Event(PROGRAM_CHANGED));
  }

  let restoredAllReplaced = true;
  for (const { before, afterRev } of receipt.replacedRoutines) {
    const res = await saveFn(h, {
      id: before.id,
      baseRev: afterRev,
      name: before.name,
      exercises: before.exercises,
    });
    if (res.state !== "saved") restoredAllReplaced = false;
  }

  const createdCount = receipt.createdRoutineIds.length;
  if (!restoredAllReplaced) {
    return {
      ok: false,
      message: "Schedule and program restored, but one replaced routine could not be reverted.",
    };
  }
  if (createdCount > 0) {
    const noun = createdCount === 1 ? "routine stays" : "routines stay";
    return {
      ok: true,
      message: `Schedule and program restored. The ${createdCount} new ${noun} in Routines.`,
    };
  }
  return { ok: true, message: "Schedule and program restored." };
}

/** Determine the current week (1..4) and today's suggested day index for an active ProgramDoc. */
export function activeProgramProgress(
  doc: ProgramDoc,
  todayIso: string,
): { week: number; dayIndex: number; todayDay: ProgramDayDoc } {
  const startMs = Date.parse(`${doc.schedule.start}T12:00:00Z`);
  const todayMs = Date.parse(`${todayIso}T12:00:00Z`);
  const diffDays = Number.isFinite(startMs) && Number.isFinite(todayMs)
    ? Math.max(0, Math.floor((todayMs - startMs) / 86_400_000))
    : 0;
  const week = Math.min(doc.weeks, Math.floor(diffDays / 7) + 1);
  // JS getUTCDay(): Sun=0..Sat=6 -> Mon=0..Sun=6
  const todayWeekday = Number.isFinite(todayMs) ? (new Date(todayMs).getUTCDay() + 6) % 7 : 0;
  const exactIndex = doc.days.findIndex((d) => d.weekday === todayWeekday);
  const nextIndex = exactIndex >= 0
    ? exactIndex
    : Math.max(0, doc.days.findIndex((d) => d.weekday > todayWeekday));
  const dayIndex = nextIndex >= 0 && nextIndex < doc.days.length ? nextIndex : 0;
  return { week, dayIndex, todayDay: doc.days[dayIndex] ?? doc.days[0] };
}
