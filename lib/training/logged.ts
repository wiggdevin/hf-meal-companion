// The workout log next to the sessions of Train: what a watch or Apple Health measured, and what the person logged on Body or told the coach.
// Today loads this, so it stays small.
import { localDateOf } from "@/lib/health/daily";
import { MODALITY_LABELS, sameSession, withoutManualCopies, workoutMinutes, type Workout } from "@/lib/health/workouts";
import type { SessionKind } from "@/lib/training/schema";
import type { Trained } from "@/lib/training/trained";

/** The log keeps where a workout came from, not which device measured it. */
const SOURCES: Record<string, string> = { manual: "Added by you", apple_healthkit: "From Apple Health", oura: "From Oura" };
export const sourceText = (w: Pick<Workout, "source">): string => SOURCES[w.source] ?? "From another app";
export const loggedName = (w: Pick<Workout, "title" | "modality">): string => w.title ?? MODALITY_LABELS[w.modality];

/** Every workout of the log once, without those that a session of Train stands behind: its own row, the watch's record of it, and a record
 *  that the account has not matched yet. Two that the person told apart stay two. */
export function loggedOnly(workouts: readonly Workout[], sessions: readonly Pick<Trained, "kind" | "startedAt" | "endedAt">[]): Workout[] {
  const apart = new Set(workouts.flatMap((w) => w.unlinkedWorkoutIds ?? [])), out: Workout[] = [];
  for (const w of withoutManualCopies([...workouts])) {
    const ofSession = w.sessionId || (!apart.has(w.id) && sessions.some((s) =>
      (s.kind === "lift" ? "strength" : "endurance") === w.modality && sameSession(w, { start: s.startedAt, end: s.endedAt })));
    if (!ofSession && !out.some((o) => o.modality === w.modality && sameSession(o, w))) out.push(w);
  }
  return out;
}

const NAMES: readonly [RegExp, SessionKind | undefined][] = [
  [/\b(?:runs?|running|jog\w*|sprints?|parkrun|treadmill|marathon)\b/i, "run"],
  [/\b(?:rides?|riding|bik(?:e|es|ing)|cycl(?:e|ing)|spin(?:ning)?|peloton)\b/i, "ride"],
  [/\b(?:walk\w*|hik\w+|sw[ai]m\w*|row(?:ing)?|ski\w*|skat\w+|elliptical|stair\w*|danc\w+)\b/i, undefined],
];
/** Kilometres an hour. Slower is a walk, and faster is no run. */
const [WALK, RIDE] = [6, 20];
/** What a workout can count as. Null is cardio that says no more: a run or a ride, whichever the day asks for. A walk, mobility and the like
 *  are undefined and count for no plan. */
export function kindOf(w: Pick<Workout, "modality" | "title" | "distanceM" | "start" | "end">): SessionKind | null | undefined {
  if (w.modality === "strength") return "lift";
  const named = NAMES.find(([words]) => w.title !== null && words.test(w.title)); if (named) return named[1];
  if (w.modality !== "endurance") return undefined;
  const speed = w.distanceM ? w.distanceM * 3600 / (Date.parse(w.end) - Date.parse(w.start)) : null;
  return speed === null ? null : speed < WALK ? undefined : speed > RIDE ? "ride" : null;
}

/** What was trained, with what the workout log adds to it, the earliest end first. */
export function withLogged(trained: Trained[], workouts: readonly Workout[]): Trained[] {
  const more = loggedOnly(workouts, trained).flatMap((w): Trained[] => {
    const kind = kindOf(w); if (kind === undefined) return [];
    return [{ id: w.id, kind, name: kind === null ? loggedName(w) : w.title, date: localDateOf(w.start, w.tz), startedAt: w.start, endedAt: w.end,
      minutes: workoutMinutes(w), distanceM: w.distanceM, lifts: null, logged: sourceText(w) }];
  });
  return more.length ? [...trained, ...more].sort((a, b) => a.endedAt.localeCompare(b.endedAt)) : trained;
}
