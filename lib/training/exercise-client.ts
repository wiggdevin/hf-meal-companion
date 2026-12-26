// Changes the exercises of a workout in the program that this phone holds, and takes that back.
import type { AccountHandle } from "@/lib/device/account";
import { writeAccountItem } from "@/lib/device/account-storage";
import { weekdayIndex } from "@/lib/today/calendar";
import { plannedDay, planKey, PROGRAM_CHANGED, PROGRAM_DOC_KEY, programOver, readActiveProgram } from "@/lib/training/active-program";
import { changeExercises, changeWhatFits, type DayExercises, type ExerciseChange } from "@/lib/training/exercise-changes";
import { NO_WORKOUT, NOT_STORED, originOf } from "@/lib/training/moves";
import type { ProgramDayDoc, ProgramDoc } from "@/lib/training/program-builder";
import { readRoutines, saveRoutine } from "@/lib/training/routines-client";

/** `workout`: the name that the person was told. `date`: that day alone. Without it, every week. */
export type ExerciseAsk = { workout: string; date?: string; changes: readonly ExerciseChange[] };
/** What one workout asks for: its exercises, and those of each date that has a list of its own. */
type Held = { exercises: string[]; once: DayExercises[] };
/** `plan` names the program that was changed, so an Undo never writes into the one that took its place. `copy`: the id of its saved
 *  routine, when that was changed too, or may have been: the answer can get lost. */
export type ExerciseReceipt = { plan: string; weekday: number; before: Held; after: Held; copy?: string };
/** `copyKept`: the saved routine of that workout may have other exercises. */
export type ExerciseResult = { state: "changed"; exercises: string[]; copyKept: boolean; receipt: ExerciseReceipt } | { state: "refused"; reason: string };
type Deps = { readRoutinesImpl?: typeof readRoutines; saveRoutineImpl?: typeof saveRoutine };

/** With the account in it: two people who start the same program on one day hold the same program. */
const keyOf = (h: AccountHandle, doc: ProgramDoc) => `${h.userId} ${planKey(doc)}`;
const trimmed = (list: string[]) => list.map((x) => x.trim());
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const heldBy = (doc: ProgramDoc, day: ProgramDayDoc): Held => ({ exercises: day.exercises, once: (doc.once ?? []).filter((o) => weekdayIndex(o.date) === day.weekday) });
function save(h: AccountHandle, { once = [], ...doc }: ProgramDoc, weekday: number, held: Held): boolean {
  const lists = [...once.filter((o) => weekdayIndex(o.date) !== weekday), ...held.once];
  const next: ProgramDoc = { ...doc, days: doc.days.map((d) => (d.weekday === weekday ? { ...d, exercises: held.exercises } : d)), ...(lists.length ? { once: lists } : {}) };
  if (!writeAccountItem(h, PROGRAM_DOC_KEY, JSON.stringify(next))) return false;
  window.dispatchEvent(new Event(PROGRAM_CHANGED));
  return true;
}

/** The program first: that is what Start uses, and it needs no connection. All of the changes are made, or none. */
export async function changeWorkout(h: AccountHandle, { workout, date, changes }: ExerciseAsk, today: string, deps: Deps = {}): Promise<ExerciseResult> {
  const refused = (reason: string): ExerciseResult => ({ state: "refused", reason });
  const doc = readActiveProgram(h), named = (d: ProgramDayDoc) => d.name.trim() === workout.trim();
  if (!doc || programOver(doc, date ?? today)) return refused("Only a program that you follow on Train has exercises to change.");
  if (date !== undefined && date < today) return refused("That day is over. Pick today or a later day.");
  const origin = date === undefined ? null : originOf(doc.moves, date), found = date === undefined ? doc.days.find(named) : origin && plannedDay(doc, origin);
  if (!found) return refused(date === undefined ? `${workout} is not in your program.` : NO_WORKOUT);
  if (!named(found)) return refused("Your training plan changed since then, so nothing changed. Ask again.");
  const after = changeExercises(found.exercises, changes); if ("reason" in after) return refused(after.reason);
  const before = heldBy(doc, doc.days.find((d) => d.weekday === found.weekday)!);
  const next: Held = origin ? { ...before, once: [...before.once.filter((o) => o.date !== origin), { date: origin, exercises: after }] }
    // A date with a list of its own gets each change that its list can take: one that was made there before does not stop the others.
    : { exercises: after, once: before.once.map((o) => ({ ...o, exercises: changeWhatFits(o.exercises, changes) })) };
  if (!save(h, doc, found.weekday, next)) return refused(NOT_STORED);
  const id = origin ? null : found.routineId, copy = id ? await changeCopy(h, id, before.exercises, after, deps) : null;
  return { state: "changed", exercises: after, copyKept: copy?.kept ?? false, receipt: { plan: keyOf(h, doc), weekday: found.weekday, before, after: next, ...(id && copy?.sent ? { copy: id } : {}) } };
}
/** Train also keeps each workout as a saved routine. One that the person has changed there is theirs, and stays. */
async function changeCopy(h: AccountHandle, id: string, before: string[], after: string[], deps: Deps): Promise<{ kept: boolean; sent: boolean }> {
  const read = await (deps.readRoutinesImpl ?? readRoutines)(h); if (read.state !== "read") return { kept: true, sent: false };
  const mine = read.routines.find((r) => r.id === id); if (!mine || same(mine.exercises, trimmed(after))) return { kept: false, sent: false };
  if (!same(mine.exercises, trimmed(before))) return { kept: true, sent: false };
  const saved = await (deps.saveRoutineImpl ?? saveRoutine)(h, { id, baseRev: mine.rev, name: mine.name, exercises: after });
  return { kept: saved.state !== "saved", sent: true };
}
/** Whether that routine is settled: as it was before the change, or as the person has made it since. */
async function restoreCopy(h: AccountHandle, id: string, before: string[], after: string[], deps: Deps): Promise<boolean> {
  const read = await (deps.readRoutinesImpl ?? readRoutines)(h); if (read.state !== "read") return false;
  const mine = read.routines.find((r) => r.id === id); if (!mine || !same(mine.exercises, trimmed(after))) return true;
  return (await (deps.saveRoutineImpl ?? saveRoutine)(h, { id, baseRev: mine.rev, name: mine.name, exercises: before })).state === "saved";
}

/** Only while the workout is as the change left it. A second try goes on with the routine that the first one could not reach. */
export async function undoWorkoutChange(h: AccountHandle, { plan, weekday, before, after, copy }: ExerciseReceipt, deps: Deps = {}): Promise<{ ok: boolean; reason?: string }> {
  const doc = readActiveProgram(h), day = doc?.days.find((d) => d.weekday === weekday), now = doc && day && keyOf(h, doc) === plan ? heldBy(doc, day) : null;
  if (!doc || !now || (!same(now, after) && !same(now, before))) return { ok: false, reason: "Your training plan changed since then, so the exercises stay as they are." };
  if (!save(h, doc, weekday, before)) return { ok: false, reason: NOT_STORED };
  return copy === undefined || await restoreCopy(h, copy, before.exercises, after.exercises, deps) ? { ok: true }
    : { ok: false, reason: "Your plan is as it was. Its saved routine still has the change. Tap Undo again when you are online." };
}
