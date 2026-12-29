// Account-scoped persistence and idempotent commit/undo for active Training Programs.
import { isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { readRoutines, saveRoutine, type Routine } from "@/lib/training/routines-client";
import { SCHEDULE_CHANGED, SCHEDULE_KEY } from "@/lib/training/schedule";
import { PROGRAM_CHANGED, PROGRAM_DOC_KEY, routineNameForDay } from "@/lib/training/active-program";
import type { ProgramDayDoc, ProgramDoc } from "@/lib/training/program-builder";

export type ProgramUndoReceipt = {
  previousProgramRaw: string | null;
  previousScheduleRaw: string | null;
  replacedRoutines: { before: Routine; afterRev: number }[];
  createdRoutineIds: string[];
};
export type ProgramCommitResult =
  | { state: "committed"; doc: ProgramDoc; savedCount: number; totalRoutines: number; receipt: ProgramUndoReceipt }
  | { state: "partial"; savedCount: number; totalRoutines: number; completedIds: string[]; failedReason: "offline" | "conflict" | "failed" | "storage"; message: string;
      /** Only when this try or an earlier one left something that Undo can put back. */ receipt?: ProgramUndoReceipt };
export type ProgramUndoResult = { ok: boolean; message: string };

const restoreItem = (h: AccountHandle, key: string, raw: string | null): boolean => {
  if (raw !== null) return writeAccountItem(h, key, raw);
  removeAccountItem(h, key); return readAccountItem(h, key) === null;
};
const notifyChanged = () => {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SCHEDULE_CHANGED));
  window.dispatchEvent(new Event(PROGRAM_CHANGED));
};
const sameExercises = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x.trim() === b[i].trim());

/** Per routine: what stood there before a try that did not finish, what that try sent, and on which revision. */
type Held = Map<string, { before: Routine | null; rev: number; sent: Pick<Routine, "name" | "exercises"> | null }>;
/** The week before a save that may have stopped halfway, and the schedule that it wrote. */
type Half = { before: string | null; wrote: string };
const HELD_KEY = "training-program-held";
/** One sign-in's own (its epoch), so it never crosses accounts; a copy in the account's storage lives through a reload. */
let unfinished: { epoch: number; held: Held; week: Half | null } = { epoch: -1, held: new Map(), week: null };
const routineLike = (v: unknown): v is Pick<Routine, "name" | "exercises"> =>
  typeof (v as Routine | null)?.name === "string" && Array.isArray((v as Routine).exercises);
function stored(h: AccountHandle): { held: Held; week: Half | null } {
  try {
    const { held, week } = JSON.parse(readAccountItem(h, HELD_KEY) ?? "null") as { held: (Held extends Map<infer K, infer V> ? [K, V] : never)[]; week: Half | null };
    return {
      held: new Map(held.filter(([id, m]) => typeof m.rev === "number" && (m.sent === null || routineLike(m.sent))
        && (m.before === null || (m.before.id === id && routineLike(m.before))))),
      week: typeof week?.wrote === "string" && (week.before === null || typeof week.before === "string") ? week : null,
    };
  } catch { return { held: new Map(), week: null }; }
}
const sameRoutine = (a: Pick<Routine, "name" | "exercises">, b: Pick<Routine, "name" | "exercises">) =>
  a.name.trim() === b.name.trim() && sameExercises(a.exercises, b.exercises);
/** Still as an unfinished try left it, or as it was sent when only the answer got lost. */
const leftBy = (m: { rev: number; sent: Pick<Routine, "name" | "exercises"> | null }, now: Routine | undefined) =>
  m.rev === (now?.rev ?? 0) || (now !== undefined && m.sent !== null && m.rev + 1 === now.rev && sameRoutine(now, m.sent));

/** Commit order: lift-day routines (CAS), schedule, then program doc last so partial state never looks active. */
export async function commitProgram(
  h: AccountHandle, doc: ProgramDoc, deps: { readRoutinesImpl?: typeof readRoutines; saveRoutineImpl?: typeof saveRoutine } = {},
): Promise<ProgramCommitResult> {
  const [readFn, saveFn] = [deps.readRoutinesImpl ?? readRoutines, deps.saveRoutineImpl ?? saveRoutine];
  const liftDays = doc.days.filter((d): d is ProgramDayDoc & { routineId: string } => d.kind === "lift" && typeof d.routineId === "string" && d.routineId !== "");
  const totalRoutines = liftDays.length;
  const partial = (completedIds: string[], failedReason: "offline" | "conflict" | "failed" | "storage", message: string): Extract<ProgramCommitResult, { state: "partial" }> =>
    ({ state: "partial", savedCount: completedIds.length, totalRoutines, completedIds, failedReason, message });

  if (!isCurrent(h) || isAccountClosing()) return partial([], "failed", `0 of ${totalRoutines} days saved, retry`);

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
  if (unfinished.epoch !== h.epoch) unfinished = { epoch: h.epoch, ...stored(h) };
  const state = unfinished, { held } = state;
  const keep = () => {
    if (!isCurrent(h) || isAccountClosing()) return;
    if (held.size || state.week) writeAccountItem(h, HELD_KEY, JSON.stringify({ held: [...held], week: state.week }));
    else removeAccountItem(h, HELD_KEY);
  };
  const undoes = (id: string, before: Routine | null, afterRev: number) => {
    if (before) replacedRoutines.push({ before, afterRev }); else createdRoutineIds.push(id);
  };
  // Days that an unfinished try saved and this one did not come to.
  const sweep = () => {
    for (const [id, mine] of held) {
      const now = byId.get(id);
      if (now && !completedIds.includes(id) && now.rev > (mine.before?.rev ?? 0) && leftBy(mine, now)) undoes(id, mine.before, now.rev);
    }
  };
  /** The schedule as it was before this save, or before the one that left half a week behind. */
  const earlierSchedule = () => {
    const now = readAccountItem(h, SCHEDULE_KEY);
    return state.week && state.week.wrote === now ? state.week.before : now;
  };
  const stopped = (failedReason: "offline" | "conflict" | "failed" | "storage", message: string): ProgramCommitResult => {
    keep(); sweep();
    const previousScheduleRaw = earlierSchedule(), halfWeek = previousScheduleRaw !== readAccountItem(h, SCHEDULE_KEY);
    const res = partial(completedIds, failedReason, message);
    if (halfWeek || replacedRoutines.length > 0) {
      res.receipt = { previousProgramRaw: readAccountItem(h, PROGRAM_DOC_KEY), previousScheduleRaw, replacedRoutines, createdRoutineIds };
    }
    return res;
  };

  for (const day of liftDays) {
    const sent = { name: routineNameForDay(doc.name, day.name), exercises: day.exercises };
    const existing = byId.get(day.routineId);
    const rev = existing?.rev ?? 0;
    // Written by an earlier try: Undo brings back what stood there before that one.
    const mine = held.get(day.routineId);
    const ours = mine && leftBy(mine, existing) ? mine : null;
    if (existing && sameRoutine(existing, sent)) {
      if (ours) { undoes(day.routineId, ours.before, rev); held.set(day.routineId, { ...ours, rev, sent: null }); }
      completedIds.push(day.routineId); continue;
    }
    const before = ours ? ours.before : existing ?? null;
    held.set(day.routineId, { before, rev, sent }); keep();
    const saved = await saveFn(h, { id: day.routineId, baseRev: rev, ...sent });
    if (saved.state !== "saved") return stopped(saved.state, `${completedIds.length} of ${totalRoutines} days saved, retry`);
    completedIds.push(day.routineId); undoes(day.routineId, before, saved.routine.rev);
    held.set(day.routineId, { before, rev: saved.routine.rev, sent: null }); keep();
  }
  sweep(); // Days that an unfinished try saved and this program no longer has.

  // Read now and not before the requests: the person can change the week while they run, and Undo owes them that one.
  const [previousProgramRaw, previousScheduleRaw] = [readAccountItem(h, PROGRAM_DOC_KEY), earlierSchedule()];
  const wrote = JSON.stringify({ start: doc.schedule.start, count: doc.schedule.count, name: doc.name.slice(0, 60) }), older = state.week;
  state.week = { before: previousScheduleRaw, wrote }; keep(); // Before the write: a phone that refuses the next one may refuse this too.
  if (!writeAccountItem(h, SCHEDULE_KEY, wrote)) {
    state.week = older;
    return stopped("storage", "Could not save schedule on this device, retry");
  }
  if (!writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(doc))) {
    if (!restoreItem(h, SCHEDULE_KEY, previousScheduleRaw)) {
      return stopped("storage", "Only half of your week is saved on this phone. Free some space, then retry.");
    }
    state.week = null;
    return stopped("storage", "Could not save program on this device, retry");
  }
  // What another program's unfinished try replaced stays known, for when that one is added after all.
  for (const [id, mine] of held) if (!mine.before || liftDays.some((d) => d.routineId === id)) held.delete(id);
  state.week = null; keep();
  notifyChanged();
  return { state: "committed", doc, savedCount: completedIds.length, totalRoutines, receipt: { previousProgramRaw, previousScheduleRaw, replacedRoutines, createdRoutineIds } };
}

export async function undoProgramCommit(h: AccountHandle, receipt: ProgramUndoReceipt, deps: { saveRoutineImpl?: typeof saveRoutine } = {}): Promise<ProgramUndoResult> {
  if (!isCurrent(h) || isAccountClosing()) return { ok: false, message: "Signed out — nothing was changed." };
  const saveFn = deps.saveRoutineImpl ?? saveRoutine;
  // Both or neither: a schedule and a program that belong to different weeks would be worse than no Undo. The one that frees the most room
  // goes first, so a phone that is nearly full still takes the other one, or takes the first one back.
  const [first, second] = ([[SCHEDULE_KEY, receipt.previousScheduleRaw], [PROGRAM_DOC_KEY, receipt.previousProgramRaw]] as const)
    .map(([key, before]) => { const added = readAccountItem(h, key); return { key, before, added, grows: (before?.length ?? 0) - (added?.length ?? 0) }; })
    .sort((x, y) => x.grows - y.grows);
  const firstBack = restoreItem(h, first.key, first.before);
  if (!firstBack || !restoreItem(h, second.key, second.before)) {
    if (firstBack && !restoreItem(h, first.key, first.added)) {
      notifyChanged();
      return { ok: false, message: "This phone could store only a part of your earlier week. Free some space, then add the program you want again." };
    }
    return { ok: false, message: "Nothing was undone: this phone could not store your earlier week." };
  }
  notifyChanged();

  let restoredAll = true;
  for (const { before, afterRev } of receipt.replacedRoutines) {
    const res = await saveFn(h, { id: before.id, baseRev: afterRev, name: before.name, exercises: before.exercises });
    if (res.state !== "saved") restoredAll = false;
  }
  if (receipt.replacedRoutines.length > 0) notifyChanged(); // An open list of routines read them before they were back.
  if (!restoredAll) return { ok: false, message: "Schedule and program restored, but one replaced routine could not be reverted." };
  const n = receipt.createdRoutineIds.length;
  return { ok: true, message: n > 0 ? `Schedule and program restored. The ${n} new ${n === 1 ? "routine stays" : "routines stay"} in Routines.` : "Schedule and program restored." };
}
