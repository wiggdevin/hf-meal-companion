/** Read-only, clock-free projection of an account's plates (`previewDay`) and training sessions for a date. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { previewDay } from "@/lib/server/preview-day";
import { sessionsOnDate } from "@/lib/server/training-sessions";
import { isCalendarDate } from "@/lib/server/validate";
import type { TrainingSession } from "@/lib/training/schema";
import { liveSets } from "@/lib/training/shared";
/** Leaves a 1-day margin on both ends because `sessionsOnDate` queries +/- 1 UTC day. */
export function parseTrainingDate(raw: string | null): string {
  if (raw === null || !isCalendarDate(raw) || raw < "0001-01-02" || raw > "9999-12-29") throw new HttpError(400, "bad_request", "date must be a calendar date (YYYY-MM-DD).");
  return raw;
}
const projectSession = (s: TrainingSession) => ({
  id: s.id, rev: s.rev, detailsRev: s.detailsRev, kind: s.kind, origin: s.origin, status: s.status, tz: s.tz,
  startedAt: s.startedAt, endedAt: s.endedAt, title: s.details.title, rpe: s.details.rpe, activeKcal: s.details.activeKcal, distanceM: s.details.distanceM,
  // Omit notes and history; `rev` moves when either changes.
  sets: liveSets(s).map(({ id, rev, exercise, done, doneAt, load, unit, reps, rpe, side, group, bodyweight, suggestion }) =>
    ({ id, rev, exercise, done, doneAt, load, unit, reps, rpe, side, group, bodyweight, suggestion })),
});
export async function trainingDay(client: SupabaseClient, userId: string, date: string) {
  const [day, training] = await Promise.all([previewDay(client, userId, date), sessionsOnDate(client, userId, date)]);
  return { accountId: userId, date, day, training: { sessions: training.sessions.map(projectSession), unreadable: training.unreadable } };
}
export type TrainingDay = Awaited<ReturnType<typeof trainingDay>>;
