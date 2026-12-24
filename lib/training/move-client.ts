// Moves planned workouts to other days of the plan that this phone holds, and takes that back.
import { isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { parseProgramDoc, plannedDay, PROGRAM_CHANGED, PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { NO_WORKOUT, planMoves, type MoveAsk, type PlannedMoves, type WorkoutMove } from "@/lib/training/moves";
import { parseSchedule, SCHEDULE_CHANGED, SCHEDULE_KEY, SCHEDULE_WEEKS, scheduleDates } from "@/lib/training/schedule";

/** `plan` names the plan that was changed, so an Undo never writes into the one that took its place. */
export type MoveReceipt = { key: typeof PROGRAM_DOC_KEY | typeof SCHEDULE_KEY; plan: string; before: WorkoutMove[]; after: WorkoutMove[] };
export type MoveResult = { state: "moved"; moved: Omit<PlannedMoves, "after">; receipt: MoveReceipt } | { state: "refused"; reason: string };

/** A program and a week planned by name, each as: what does it plan for a date, before any move? */
type Plan = { key: MoveReceipt["key"]; event: string; id: string; doc: { moves?: WorkoutMove[] }; start: string; end: string; planned: (date: string) => string | null };
function planAt(h: AccountHandle, key: MoveReceipt["key"]): Plan | null {
  if (!isCurrent(h) || isAccountClosing()) return null;
  const raw = readAccountItem(h, key);
  if (key === PROGRAM_DOC_KEY) {
    const doc = parseProgramDoc(raw);
    return doc && { key, event: PROGRAM_CHANGED, id: `${doc.id} ${doc.createdAt} ${doc.schedule.start} ${doc.days.map((d) => d.weekday)}`, doc,
      start: doc.schedule.start, end: shiftCalendarDay(doc.schedule.start, doc.weeks * 7), planned: (date) => plannedDay(doc, date)?.name.trim() ?? null };
  }
  const doc = parseSchedule(raw), dates = doc && scheduleDates(doc);
  return doc && dates && { key, event: SCHEDULE_CHANGED, id: `${doc.start} ${doc.count}`, doc,
    start: doc.start, end: shiftCalendarDay(doc.start, SCHEDULE_WEEKS * 7), planned: (date) => (dates.includes(date) ? doc.name.trim() || null : null) };
}
/** The plan that speaks for a date, by the rule of `workoutOn`. A week by name speaks from the day the program is over. */
function planFor(h: AccountHandle, date: string): Plan | null {
  const program = planAt(h, PROGRAM_DOC_KEY); if (program && date < program.end) return program;
  const week = planAt(h, SCHEDULE_KEY);
  return week && program && week.start < program.end ? { ...week, start: program.end } : week;
}
function save(h: AccountHandle, plan: Plan, moves: WorkoutMove[]): boolean {
  const { moves: _old, ...doc } = plan.doc;
  if (!writeAccountItem(h, plan.key, JSON.stringify({ ...doc, ...(moves.length ? { moves } : {}) }))) return false;
  window.dispatchEvent(new Event(plan.event));
  return true;
}

/** The plan itself keeps its weekdays, so the weeks behind stay as they were. */
export function moveWorkouts(h: AccountHandle, ask: MoveAsk, today: string): MoveResult {
  const plan = planFor(h, ask.moves[0].from), before = plan?.doc.moves ?? []; if (!plan) return { state: "refused", reason: NO_WORKOUT };
  if (ask.moves.some((m) => planFor(h, m.from)?.key !== plan.key)) return { state: "refused", reason: "Those days are in two training plans, one after the other. Move the workouts of one plan at a time." };
  const done = planMoves({ ...plan, moves: before }, ask, today);
  if ("reason" in done) return { state: "refused", reason: done.name && ask.moves.length > 1 ? `${done.name}: ${done.reason}` : done.reason };
  const { after, ...moved } = done; if (!save(h, plan, after)) return { state: "refused", reason: "This phone could not store the change. Free some space and try again." };
  return { state: "moved", moved, receipt: { key: plan.key, plan: plan.id, before, after } };
}

/** Only while the plan is as the move left it: a later move, or another plan, stays. */
export function undoWorkoutMove(h: AccountHandle, { key, plan: id, before, after }: MoveReceipt): { ok: boolean; reason?: string } {
  const plan = planAt(h, key);
  if (!plan || plan.id !== id || JSON.stringify(plan.doc.moves ?? []) !== JSON.stringify(after)) return { ok: false, reason: "Your training plan changed since then, so the workout stays where it is." };
  return save(h, plan, before) ? { ok: true } : { ok: false, reason: "This phone could not store the change. Free some space and try again." };
}
