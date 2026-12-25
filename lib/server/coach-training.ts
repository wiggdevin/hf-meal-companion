/** What the coach looks up about a person's training: each workout of a range with its sets, and the saved routines. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { planForCoach, type TrainingPlan } from "@/lib/coach/training-plan";
import { movementsFor } from "@/lib/training/strength-program";
import { localDateOf } from "@/lib/health/daily";
import { MODALITY_LABELS, withoutManualCopies, workoutMinutes, type Workout } from "@/lib/health/workouts";
import { checkDays } from "@/lib/server/coach-body";
import { readableRoutines } from "@/lib/server/training-routines";
import { sessionsBehind } from "@/lib/server/training-sessions";
import { listWorkouts } from "@/lib/server/workouts";
import { distanceText, kindText, setText } from "@/lib/training/figures";
import type { TrainingSession } from "@/lib/training/schema";
import { activeMs, liveSets } from "@/lib/training/shared";

const MAX_SESSIONS = 20, MAX_WORKOUTS = 60, MAX_ROUTINES = 30;
/** The sets of one answer. A heavy month of 20 lifts with 32 sets each is about 25,000 characters. */
const MAX_SET_CHARS = 40_000;
type Exercise = { exercise: string; sets: string };
type Unit = "km" | "mi";

/** The sets that were done, one line for each exercise. Equal sets in a row are said once: "3 x 60 kg, 8 reps". */
function exercisesOf(session: TrainingSession): Exercise[] {
  const lines = new Map<string, { text: string; times: number }[]>();
  for (const set of liveSets(session).filter((s) => s.done)) {
    const text = `${set.side ? `${set.side}: ` : ""}${setText(set)}`, runs = lines.get(set.exercise) ?? [], last = runs.at(-1);
    lines.set(set.exercise, last?.text === text ? [...runs.slice(0, -1), { text, times: last.times + 1 }] : [...runs, { text, times: 1 }]);
  }
  return [...lines].map(([exercise, runs]) => ({ exercise, sets: runs.map((r) => r.times > 1 ? `${r.times} x ${r.text}` : r.text).join("; ") }));
}
const known = (fields: Record<string, unknown>) => Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null && v !== undefined));
const round = (n: number | null) => n === null ? null : Math.round(n);
const far = (metres: number | null, unit: Unit) => metres === null ? null : distanceText(metres, unit);

const ofWorkout = (w: Workout, unit: Unit, session?: TrainingSession) => known({
  date: localDateOf(w.start, w.tz), kind: session ? kindText(session.kind) : MODALITY_LABELS[w.modality], title: session?.details.title ?? w.title,
  minutes: workoutMinutes(w), active_kcal_estimate: round(w.activeKcal), distance: far(w.distanceM, unit), average_heart_rate: round(w.avgHrBpm),
  effort_of_10: w.rpe ?? session?.details.rpe,
});
const ofLive = (s: TrainingSession, unit: Unit, now: Date) => known({
  date: localDateOf(s.startedAt, s.tz), kind: kindText(s.kind), title: s.details.title, minutes: Math.round(activeMs(s, now) / 60_000),
  in_progress: true, distance: far(s.details.distanceM, unit), effort_of_10: s.details.rpe,
});

export async function trainingDays(client: SupabaseClient, userId: string, { from, to }: { from: string; to: string }, now: Date, phone?: { plan: TrainingPlan; today: string }) {
  checkDays(from, to);
  const [listed, saved, settings] = await Promise.all([
    listWorkouts(client, userId, from, to, { sessions: true }), readableRoutines(client, userId),
    client.from("user_settings").select("weight_unit").eq("user_id", userId).maybeSingle(),
  ]);
  if (settings.error) throw settings.error;
  // The phone goes by the weight unit too, until the person picks a distance unit on that phone.
  const unit: Unit = (settings.data as { weight_unit?: string } | null)?.weight_unit === "kg" ? "km" : "mi";
  const workouts = withoutManualCopies(listed).sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
  const ids = [...new Set(workouts.flatMap((w) => w.sessionId ?? []))], sessions = await sessionsBehind(client, userId, { from, to }, ids.slice(0, MAX_SESSIONS));
  // Two synced parts can carry one session: its sets are said once, with the longest.
  const longest = new Map<string, Workout>();
  for (const w of workouts) if (w.sessionId && workoutMinutes(w) > workoutMinutes(longest.get(w.sessionId) ?? { start: w.start, end: w.start })) longest.set(w.sessionId, w);
  const behind = (w: Workout) => longest.get(w.sessionId ?? "") === w ? sessions.found.find((s) => s.status === "finished" && s.id === w.sessionId) : undefined;
  const all = [
    ...workouts.map((w) => { const session = behind(w); return { at: w.start, session, row: ofWorkout(w, unit, session) }; }),
    ...sessions.found.filter((s) => s.status !== "finished").map((s) => ({ at: s.startedAt, session: s, row: ofLive(s, unit, now) })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  let room = MAX_SET_CHARS, cut = ids.length > MAX_SESSIONS;
  const rows = all.slice(0, MAX_WORKOUTS).map(({ row, session }) => {
    if (!session) return row;
    const sets = exercisesOf(session), kept = sets.filter((e) => (room -= e.exercise.length + e.sets.length) >= 0);
    cut ||= kept.length < sets.length;
    return { ...row, exercises: kept };
  });
  return {
    workouts: rows,
    ...(cut ? { sets_of_older_lifts_left_out: true } : {}), ...(all.length > MAX_WORKOUTS ? { older_workouts_left_out: true } : {}),
    ...(sessions.unreadable ? { sessions_that_could_not_be_read: sessions.unreadable } : {}),
    routines: saved.routines.slice(0, MAX_ROUTINES).map((r) => ({ name: r.name, exercises: r.exercises })),
    ...(saved.routines.length > MAX_ROUTINES ? { routines_left_out: saved.routines.length - MAX_ROUTINES } : {}),
    ...(saved.unreadable ? { routines_that_could_not_be_read: saved.unreadable } : {}),
    ...(phone ? { plan: { ...planForCoach(phone.plan, phone.today), ...(phone.plan.equipment ? { library: movementsFor(phone.plan.equipment) } : {}) } } : {}),
  };
}
