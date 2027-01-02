// Moves planned workouts to other days of the plan that this phone holds, and takes that back.
import { isAccountClosing, isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { parseProgramDoc, plannedDay, planKey, PROGRAM_CHANGED, PROGRAM_DOC_KEY } from "@/lib/training/active-program";
import { ENDURANCE_DAYS, enduranceName, makeEndurancePlan, readEndurancePlan, saveEndurancePlan, type Sport } from "@/lib/training/endurance-plan";
import { NO_WORKOUT, NOT_STORED, placeOf, PLAN_CHANGED, planMoves, type MoveAsk, type PlannedMoves, type WorkoutMove } from "@/lib/training/moves";
import { parseSchedule, SCHEDULE_CHANGED, SCHEDULE_KEY, SCHEDULE_WEEKS, scheduleDates } from "@/lib/training/schedule";

/** `plan` names the plan that was changed, so an Undo never writes into the one that took its place. In a plan of runs or rides, `before` and
 *  `after` hold the id of each session with its day. */
export type MoveReceipt = { key: typeof PROGRAM_DOC_KEY | typeof SCHEDULE_KEY | Sport; plan: string; before: WorkoutMove[]; after: WorkoutMove[] };
export type MoveResult = { state: "moved"; moved: Omit<PlannedMoves, "after">; receipt: MoveReceipt } | { state: "refused"; reason: string };

/** Each plan as: what does it plan for a date, before the `moves` that it holds? `held` is what a move changes, and `after` that once these moves are made. */
type Plan = { key: MoveReceipt["key"]; id: string; moves: WorkoutMove[]; start: string; end: string; planned: (date: string) => string | null;
  /** The day of a race, which no workout takes and the race does not leave. */ race?: string;
  held: WorkoutMove[]; after: (moves: WorkoutMove[]) => WorkoutMove[]; put: (held: WorkoutMove[]) => boolean };
/** A program, or a week planned by name: the moves stand beside its weekdays. */
function movesBeside(h: AccountHandle, key: string, event: string, { moves = [], ...doc }: { moves?: WorkoutMove[] }): Pick<Plan, "moves" | "held" | "after" | "put"> {
  return { moves, held: moves, after: (next) => next, put: (next) => {
    if (!writeAccountItem(h, key, JSON.stringify({ ...doc, ...(next.length ? { moves: next } : {}) }))) return false;
    window.dispatchEvent(new Event(event));
    return true;
  } };
}
/** In a plan of runs or rides each session carries its own day. The day that a new plan gives it is where it was moved from. */
function runsAt(h: AccountHandle, sport: Sport): Plan | null {
  const doc = readEndurancePlan(h, sport); if (!doc) return null;
  const { sessions, start } = doc, first = makeEndurancePlan(start, sport, null).sessions, now = new Map(sessions.map((s) => [s.id, s.date]));
  if (first.some((s) => !now.has(s.id))) return null;
  return { key: sport, id: start, start, end: shiftCalendarDay(start, ENDURANCE_DAYS),
    moves: first.map((s) => ({ from: s.date, to: now.get(s.id)! })).filter((m) => m.from !== m.to),
    planned: (date) => { const s = first.find((x) => x.date === date); return s ? enduranceName(s, sport) : null; },
    held: first.map((s) => ({ from: s.id, to: now.get(s.id)! })), after: (moves) => first.map((s) => ({ from: s.id, to: placeOf(moves, s.date) })),
    put: (next) => saveEndurancePlan(h, { ...doc, sessions: sessions.map((s) => ({ ...s, date: placeOf(next, s.id) })) }) };
}
function planAt(h: AccountHandle, key: MoveReceipt["key"]): Plan | null {
  if (!isCurrent(h) || isAccountClosing()) return null;
  if (key === "run" || key === "ride") return runsAt(h, key);
  const raw = readAccountItem(h, key);
  if (key === PROGRAM_DOC_KEY) {
    const doc = parseProgramDoc(raw);
    return doc && { key, id: planKey(doc), ...movesBeside(h, key, PROGRAM_CHANGED, doc),
      start: doc.schedule.start, end: shiftCalendarDay(doc.schedule.start, doc.weeks * 7), planned: (date) => plannedDay(doc, date)?.name.trim() ?? null, race: doc.race?.date };
  }
  const doc = parseSchedule(raw), dates = doc && scheduleDates(doc);
  return doc && dates && { key, id: `${doc.start} ${doc.count}`, ...movesBeside(h, key, SCHEDULE_CHANGED, doc),
    start: doc.start, end: shiftCalendarDay(doc.start, SCHEDULE_WEEKS * 7), planned: (date) => (dates.includes(date) ? doc.name.trim() || null : null) };
}
/** The plan that speaks for a date, by the rule of `workoutOn`. A week by name speaks from the day the program is over. */
function planFor(h: AccountHandle, date: string): Plan | null {
  const program = planAt(h, PROGRAM_DOC_KEY); if (program && date < program.end) return program;
  const week = planAt(h, SCHEDULE_KEY);
  return week && program && week.start < program.end ? { ...week, start: program.end } : week;
}

/** The plan itself keeps its weekdays, so the weeks behind stay as they were. */
export function moveWorkouts(h: AccountHandle, ask: MoveAsk, today: string): MoveResult {
  const main = planFor(h, ask.moves[0].from), twoPlans = main !== null && ask.moves.some((m) => planFor(h, m.from)?.key !== main.key);
  if (main?.race && ask.moves.some((m) => m.from === main.race || m.to === main.race)) {
    return { state: "refused", reason: "The race stays on its day. For another date, make a new race plan." };
  }
  // The runs and rides stand beside the program, on days of their own. The plan that holds these workouts is the one that they move in.
  const tried = [main, planAt(h, "run"), planAt(h, "ride")].flatMap((plan) => (plan ? [{ plan, done: planMoves({ ...plan, end: plan.race ?? plan.end }, ask, today) }] : []));
  const { plan, done } = tried.find((t) => !("reason" in t.done && (t.done.reason === NO_WORKOUT || t.done.reason === PLAN_CHANGED))) ?? tried[0] ?? {};
  if (!plan || !done) return { state: "refused", reason: NO_WORKOUT };
  if (plan === main && twoPlans) return { state: "refused", reason: "Those days are in two training plans, one after the other. Move the workouts of one plan at a time." };
  if ("reason" in done) return { state: "refused", reason: done.name && ask.moves.length > 1 ? `${done.name}: ${done.reason}` : done.reason };
  const { after: moves, ...moved } = done, after = plan.after(moves); if (!plan.put(after)) return { state: "refused", reason: NOT_STORED };
  return { state: "moved", moved, receipt: { key: plan.key, plan: plan.id, before: plan.held, after } };
}

/** Only while the plan is as the move left it: a later move, or another plan, stays. */
export function undoWorkoutMove(h: AccountHandle, { key, plan: id, before, after }: MoveReceipt): { ok: boolean; reason?: string } {
  const plan = planAt(h, key);
  if (!plan || plan.id !== id || JSON.stringify(plan.held) !== JSON.stringify(after)) return { ok: false, reason: "Your training plan changed since then, so the workout stays where it is." };
  return plan.put(before) ? { ok: true } : { ok: false, reason: NOT_STORED };
}
