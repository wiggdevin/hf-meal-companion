// Moves a planned workout to another day of the plan that this phone holds, and takes that move back.
import { isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { parseProgramDoc, plannedDay, PROGRAM_CHANGED, PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { moveProblem, originOf, withMove, type WorkoutMove } from "@/lib/training/moves";
import { parseSchedule, SCHEDULE_CHANGED, SCHEDULE_KEY, SCHEDULE_WEEKS, scheduleDates } from "@/lib/training/schedule";

/** `plan` names the plan that was changed, so an Undo never writes into the one that took its place. */
export type MoveReceipt = { key: typeof PROGRAM_DOC_KEY | typeof SCHEDULE_KEY; plan: string; before: WorkoutMove[]; after: WorkoutMove[] };
/** `swapped` stood on the new day and takes the old one. `weeks`: in how many weeks it moves. */
export type MovedWorkout = { name: string; swapped: string | null; weeks: number };
export type MoveResult = { state: "moved"; moved: MovedWorkout; receipt: MoveReceipt } | { state: "refused"; reason: string };

/** A program and a week planned by name, each as: what does it plan for a date, before any move? */
type Plan = { key: MoveReceipt["key"]; event: string; id: string; doc: { moves?: WorkoutMove[] }; start: string; end: string; planned: (date: string) => string | null };
function planAt(h: AccountHandle, key: MoveReceipt["key"]): Plan | null {
  if (!isCurrent(h) || isAccountClosing()) return null;
  const raw = readAccountItem(h, key);
  if (key === PROGRAM_DOC_KEY) {
    const doc = parseProgramDoc(raw);
    return doc && { key, event: PROGRAM_CHANGED, id: `${doc.id} ${doc.createdAt} ${doc.schedule.start} ${doc.days.map((d) => d.weekday)}`, doc,
      start: doc.schedule.start, end: shiftCalendarDay(doc.schedule.start, doc.weeks * 7), planned: (date) => plannedDay(doc, date)?.name ?? null };
  }
  const doc = parseSchedule(raw), dates = doc && scheduleDates(doc);
  return doc && dates && { key, event: SCHEDULE_CHANGED, id: `${doc.start} ${doc.count}`, doc,
    start: doc.start, end: shiftCalendarDay(doc.start, SCHEDULE_WEEKS * 7), planned: (date) => (dates.includes(date) ? doc.name.trim() || null : null) };
}
/** The plan that speaks for a date, by the rule of `workoutOn`. */
function planFor(h: AccountHandle, date: string): Plan | null {
  const program = planAt(h, PROGRAM_DOC_KEY);
  return program && date < program.end ? program : planAt(h, SCHEDULE_KEY);
}
const standsOn = (plan: Plan, moves: readonly WorkoutMove[], date: string): string | null => { const origin = originOf(moves, date); return origin === null ? null : plan.planned(origin); };
function save(h: AccountHandle, plan: Plan, moves: WorkoutMove[]): boolean {
  const { moves: _old, ...doc } = plan.doc;
  if (!writeAccountItem(h, plan.key, JSON.stringify({ ...doc, ...(moves.length ? { moves } : {}) }))) return false;
  window.dispatchEvent(new Event(plan.event));
  return true;
}

/** `workout`: the name it must still have on `from`. `everyWeek`: this week and each week that is left. The plan itself keeps its weekdays, so the weeks behind stay as they were. */
export function moveWorkout(h: AccountHandle, { from, to, everyWeek, workout }: { from: string; to: string; everyWeek?: boolean; workout?: string }, today: string): MoveResult {
  const refused = (reason: string) => ({ state: "refused" as const, reason });
  const plan = planFor(h, from), before = plan?.doc.moves ?? [], name = plan && standsOn(plan, before, from);
  if (!plan || name === null) return refused("No workout is planned on that day.");
  if (workout !== undefined && workout.trim() !== name.trim()) return refused("Your training plan changed since then, so nothing moved. Ask again.");
  const problem = moveProblem({ from, to, everyWeek }, today); if (problem) return refused(problem);
  if (to < plan.start || to >= plan.end) return refused("Your training plan does not cover that day.");
  const swapped = standsOn(plan, before, to);
  let after = before, weeks = 0;
  for (let n = 0; n < (everyWeek ? SCHEDULE_WEEKS : 1); n += 1) {
    const move = { from: shiftCalendarDay(from, n * 7), to: shiftCalendarDay(to, n * 7) };
    // In a later week another workout can stand there, after a move of its own. Nobody asked about that one.
    if (move.to >= plan.end || standsOn(plan, after, move.from) !== name) continue;
    after = withMove(after, move, (date) => plan.planned(date) !== null); weeks += 1;
  }
  if (!save(h, plan, after)) return refused("This phone could not store the change. Free some space and try again.");
  return { state: "moved", moved: { name, swapped, weeks }, receipt: { key: plan.key, plan: plan.id, before, after } };
}

/** Only while the plan is as the move left it: a later move, or another plan, stays. */
export function undoWorkoutMove(h: AccountHandle, { key, plan: id, before, after }: MoveReceipt): { ok: boolean; reason?: string } {
  const plan = planAt(h, key);
  if (!plan || plan.id !== id || JSON.stringify(plan.doc.moves ?? []) !== JSON.stringify(after)) return { ok: false, reason: "Your training plan changed since then, so the workout stays where it is." };
  return save(h, plan, before) ? { ok: true } : { ok: false, reason: "This phone could not store the change. Free some space and try again." };
}
