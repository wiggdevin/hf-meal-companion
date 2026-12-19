// Account-scoped persistence and idempotent commit/undo for active Training Programs.
import { currentAccountOrNull, isAccountClosing, isCurrent, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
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
  | { state: "committed"; doc: ProgramDoc; savedCount: number; totalRoutines: number; receipt: ProgramUndoReceipt }
  | { state: "partial"; savedCount: number; totalRoutines: number; completedIds: string[]; failedReason: "offline" | "conflict" | "failed" | "storage"; message: string };
export type ProgramUndoResult = { ok: boolean; message: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const restoreItem = (h: AccountHandle, key: string, raw: string | null) =>
  raw === null ? removeAccountItem(h, key) : writeAccountItem(h, key, raw);
const notifyChanged = () => {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SCHEDULE_CHANGED));
  window.dispatchEvent(new Event(PROGRAM_CHANGED));
};
const sameExercises = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x.trim() === b[i].trim());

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

/** Commit order: lift-day routines (CAS), schedule, then program doc last so partial state never looks active. */
export async function commitProgram(
  h: AccountHandle, doc: ProgramDoc, deps: { readRoutinesImpl?: typeof readRoutines; saveRoutineImpl?: typeof saveRoutine } = {},
): Promise<ProgramCommitResult> {
  const [readFn, saveFn] = [deps.readRoutinesImpl ?? readRoutines, deps.saveRoutineImpl ?? saveRoutine];
  const liftDays = doc.days.filter((d): d is ProgramDayDoc & { routineId: string } => d.kind === "lift" && typeof d.routineId === "string" && d.routineId !== "");
  const totalRoutines = liftDays.length;
  const partial = (completedIds: string[], failedReason: "offline" | "conflict" | "failed" | "storage", message: string): ProgramCommitResult =>
    ({ state: "partial", savedCount: completedIds.length, totalRoutines, completedIds, failedReason, message });

  if (!isCurrent(h) || isAccountClosing()) return partial([], "failed", `0 of ${totalRoutines} days saved, retry`);
  const [previousProgramRaw, previousScheduleRaw] = [readAccountItem(h, PROGRAM_DOC_KEY), readAccountItem(h, SCHEDULE_KEY)];

  let existingRoutines: Routine[] = [];
  if (totalRoutines > 0) {
    const read = await readFn(h);
    if (read.state !== "read") {
      return partial([], read.state, read.state === "offline" ? `0 of ${totalRoutines} days saved — reconnect and retry` : `0 of ${totalRoutines} days saved, retry`);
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
    const saved = await saveFn(h, { id: day.routineId, baseRev: existing?.rev ?? 0, name, exercises: day.exercises });
    if (saved.state !== "saved") return partial(completedIds, saved.state, `${completedIds.length} of ${totalRoutines} days saved, retry`);
    completedIds.push(day.routineId);
    if (existing) replacedRoutines.push({ before: existing, afterRev: saved.routine.rev });
    else createdRoutineIds.push(saved.routine.id);
  }

  if (!writeAccountItem(h, SCHEDULE_KEY, JSON.stringify({ start: doc.schedule.start, count: doc.schedule.count, name: doc.name.slice(0, 60) }))) {
    return partial(completedIds, "storage", "Could not save schedule on this device, retry");
  }
  if (!writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc))) {
    restoreItem(h, SCHEDULE_KEY, previousScheduleRaw);
    return partial(completedIds, "storage", "Could not save program on this device, retry");
  }
  notifyChanged();
  return { state: "committed", doc, savedCount: completedIds.length, totalRoutines, receipt: { previousProgramRaw, previousScheduleRaw, replacedRoutines, createdRoutineIds } };
}

export async function undoProgramCommit(h: AccountHandle, receipt: ProgramUndoReceipt, deps: { saveRoutineImpl?: typeof saveRoutine } = {}): Promise<ProgramUndoResult> {
  if (!isCurrent(h) || isAccountClosing()) return { ok: false, message: "Signed out — nothing was changed." };
  const saveFn = deps.saveRoutineImpl ?? saveRoutine;
  restoreItem(h, SCHEDULE_KEY, receipt.previousScheduleRaw);
  restoreItem(h, PROGRAM_DOC_KEY, receipt.previousProgramRaw);
  notifyChanged();

  let restoredAll = true;
  for (const { before, afterRev } of receipt.replacedRoutines) {
    const res = await saveFn(h, { id: before.id, baseRev: afterRev, name: before.name, exercises: before.exercises });
    if (res.state !== "saved") restoredAll = false;
  }
  if (!restoredAll) return { ok: false, message: "Schedule and program restored, but one replaced routine could not be reverted." };
  const n = receipt.createdRoutineIds.length;
  return { ok: true, message: n > 0 ? `Schedule and program restored. The ${n} new ${n === 1 ? "routine stays" : "routines stay"} in Routines.` : "Schedule and program restored." };
}

export function activeProgramProgress(doc: ProgramDoc, todayIso: string): { week: number; dayIndex: number; todayDay: ProgramDayDoc } {
  const [startMs, todayMs] = [Date.parse(`${doc.schedule.start}T12:00:00Z`), Date.parse(`${todayIso}T12:00:00Z`)];
  const diffDays = Number.isFinite(startMs) && Number.isFinite(todayMs) ? Math.max(0, Math.floor((todayMs - startMs) / 86_400_000)) : 0;
  const week = Math.min(doc.weeks, Math.floor(diffDays / 7) + 1);
  const todayWeekday = Number.isFinite(todayMs) ? (new Date(todayMs).getUTCDay() + 6) % 7 : 0; // Mon=0..Sun=6
  const exact = doc.days.findIndex((d) => d.weekday === todayWeekday);
  const next = exact >= 0 ? exact : Math.max(0, doc.days.findIndex((d) => d.weekday > todayWeekday));
  const dayIndex = next >= 0 && next < doc.days.length ? next : 0;
  return { week, dayIndex, todayDay: doc.days[dayIndex] ?? doc.days[0] };
}
