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

type Sport = SessionKind | "other";
/** The first that fits counts, so a word that goes with many sports comes last: "Treadmill walk" is a walk, and "Bike sprints" a ride. */
const SPORTS: readonly [RegExp, Sport][] = [
  [/\b(?:runs?|running|jog\w*|parkrun)\b/i, "run"],
  [/\b(?:rides?|riding|bik(?:e|es|ing)|cycl(?:e|ing)|spin(?:ning)?|peloton)\b/i, "ride"],
  [/\b(?:walk\w*|hik\w+|sw[ai]m\w*|row(?:er|ing)?|ski\w*|skat\w+|elliptical|stair\w*|danc\w+|yoga|pilates|stretch\w*|mobility)\b/i, "other"],
  [/\b(?:sprints?|treadmill|marathon)\b/i, "run"],
];
/** The sport that a name tells. Undefined where it tells none that is known here. */
export const sportOf = (name: string | null): Sport | undefined => name === null ? undefined : SPORTS.find(([words]) => words.test(name))?.[1];
/** A name that says no more than "Cardio" does. */
const PLAIN = /\b(?:cardio|endurance|aerobic|zone|tempo|easy|long|steady|workout|training|session|\d+ ?km?)\b/i;
/** Kilometres an hour. Slower is a walk, and faster is no run. */
const [WALK, RIDE] = [6, 20];
/** What a workout can count as. Null is cardio that says no more: a run or a ride, whichever the day asks for. A walk, mobility, a game of
 *  tennis and the like are undefined and count for no plan. */
export function kindOf(w: Pick<Workout, "modality" | "title" | "distanceM" | "start" | "end">): SessionKind | null | undefined {
  if (w.modality === "strength") return "lift";
  const sport = sportOf(w.title); if (sport) return sport === "other" ? undefined : sport;
  if (w.modality !== "endurance") return undefined;
  if (!w.distanceM) return w.title === null || PLAIN.test(w.title) ? null : undefined;
  const speed = w.distanceM * 3600 / (Date.parse(w.end) - Date.parse(w.start));
  return speed < WALK ? undefined : speed > RIDE ? "ride" : null;
}

/** Minutes. A shorter recording was most likely started by mistake, or ended too soon and begun again. */
const LEAST = 5;
/** What was trained, with what the workout log adds to it, the earliest end first. */
export function withLogged(trained: Trained[], workouts: readonly Workout[]): Trained[] {
  const more = loggedOnly(workouts, trained).flatMap((w): Trained[] => {
    const kind = kindOf(w), minutes = workoutMinutes(w); if (kind === undefined || minutes < LEAST) return [];
    return [{ id: w.id, kind, name: kind === null ? loggedName(w) : w.title, date: localDateOf(w.start, w.tz), startedAt: w.start, endedAt: w.end,
      minutes, distanceM: kind === "lift" ? null : w.distanceM || null, lifts: null, logged: sourceText(w) }];
  });
  return more.length ? [...trained, ...more].sort((a, b) => a.endedAt.localeCompare(b.endedAt)) : trained;
}
