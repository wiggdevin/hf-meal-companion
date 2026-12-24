// Moves a planned workout to another day of the plan that this phone holds, and takes that move back.
import { isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { parseProgramDoc, plannedDay, PROGRAM_CHANGED, PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { askProblem, moveProblem, originOf, placeOf, withMove, type WorkoutMove } from "@/lib/training/moves";
import { parseSchedule, SCHEDULE_CHANGED, SCHEDULE_KEY, SCHEDULE_WEEKS, scheduleDates } from "@/lib/training/schedule";

/** `plan` names the plan that was changed, so an Undo never writes into the one that took its place. */
export type MoveReceipt = { key: typeof PROGRAM_DOC_KEY | typeof SCHEDULE_KEY; plan: string; before: WorkoutMove[]; after: WorkoutMove[] };
/** `weeks`: in how many weeks it moves. Each of `swapped` stood on the new day in that many of them, and takes the old one. */
export type MovedWorkout = { name: string; weeks: number; swapped: { name: string; weeks: number }[] };
export type MoveResult = { state: "moved"; moved: MovedWorkout; receipt: MoveReceipt } | { state: "refused"; reason: string };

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
const standsOn = (plan: Plan, moves: readonly WorkoutMove[], date: string): string | null => { const origin = originOf(moves, date); return origin === null ? null : plan.planned(origin); };
function save(h: AccountHandle, plan: Plan, moves: WorkoutMove[]): boolean {
  const { moves: _old, ...doc } = plan.doc;
  if (!writeAccountItem(h, plan.key, JSON.stringify({ ...doc, ...(moves.length ? { moves } : {}) }))) return false;
  window.dispatchEvent(new Event(plan.event));
  return true;
}

const NONE = "No workout is planned on that day.";
/** `everyWeek`: this workout, wherever it stands, in this week and each week that is left. The plan itself keeps its weekdays, so the
 *  weeks behind stay as they were. `workout`: the name that the person was told. */
export function moveWorkout(h: AccountHandle, ask: { from: string; to: string; everyWeek?: boolean; workout?: string }, today: string): MoveResult {
  const refused = (reason: string) => ({ state: "refused" as const, reason }), wrong = askProblem(ask); if (wrong) return refused(wrong);
  const plan = planFor(h, ask.from), before = plan?.doc.moves ?? []; if (!plan) return refused(NONE);
  const weeksOf = Array.from({ length: ask.everyWeek ? SCHEDULE_WEEKS : 1 }, (_, n) => n * 7), wanted = ask.workout?.trim();
  // The workout that stands on the day. For every week also the one that the plan gives that day, when it was moved away from there.
  const found = weeksOf.flatMap((days) => {
    const date = shiftCalendarDay(ask.from, days);
    return [originOf(before, date), ...(ask.everyWeek ? [date] : [])].flatMap((own) => { const name = own && plan.planned(own); return name ? [{ name, origin: shiftCalendarDay(own, -days) }] : []; });
  });
  if (!found.length) return refused(NONE);
  const mine = found.find((f) => wanted === undefined || f.name === wanted); if (!mine) return refused("Your training plan changed since then, so nothing moved. Ask again.");
  const { name, origin } = mine;
  let after = before, weeks = 0, why: string | null = null; const swapped = new Map<string, number>();
  for (const days of weeksOf) {
    const own = shiftCalendarDay(origin, days), move = { from: placeOf(after, own), to: shiftCalendarDay(ask.to, days) }, there = standsOn(plan, after, move.to);
    if (plan.planned(own) !== name) continue;
    const no = move.to < plan.start || move.to >= plan.end ? "Your training plan does not cover that day." : moveProblem(move, name, there, today);
    if (no) { why ??= no; continue; }
    after = withMove(after, move, (date) => plan.planned(date) !== null); weeks += 1;
    if (there !== null) swapped.set(there, (swapped.get(there) ?? 0) + 1);
  }
  if (weeks === 0) return refused(why ?? NONE);
  if (!save(h, plan, after)) return refused("This phone could not store the change. Free some space and try again.");
  return { state: "moved", moved: { name, weeks, swapped: [...swapped].map(([other, times]) => ({ name: other, weeks: times })) }, receipt: { key: plan.key, plan: plan.id, before, after } };
}

/** Only while the plan is as the move left it: a later move, or another plan, stays. */
export function undoWorkoutMove(h: AccountHandle, { key, plan: id, before, after }: MoveReceipt): { ok: boolean; reason?: string } {
  const plan = planAt(h, key);
  if (!plan || plan.id !== id || JSON.stringify(plan.doc.moves ?? []) !== JSON.stringify(after)) return { ok: false, reason: "Your training plan changed since then, so the workout stays where it is." };
  return save(h, plan, before) ? { ok: true } : { ok: false, reason: "This phone could not store the change. Free some space and try again." };
}
