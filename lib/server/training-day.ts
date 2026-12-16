/**
 * One account's training day: the saved plates (`previewDay`, unchanged) and the training sessions
 * of that date, each with the ids and revisions to compare after a reload. Reads only, and nothing
 * in the answer comes from the clock, so the same stored rows give the same answer.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { previewDay } from "@/lib/server/preview-day";
import { sessionsOnDate } from "@/lib/server/training-sessions";
import { isCalendarDate } from "@/lib/server/validate";
import type { TrainingSession } from "@/lib/training/schema";
import { liveSets } from "@/lib/training/shared";

/** Required: the account's day is the caller's to name. The session read looks a day either side. */
export function parseTrainingDate(raw: string | null): string {
  if (raw === null || !isCalendarDate(raw) || raw < "0001-01-02" || raw > "9999-12-29") {
    throw new HttpError(400, "bad_request", "date must be a calendar date (YYYY-MM-DD).");
  }
  return raw;
}

/** Null is unknown, never 0. Notes and edit history stay out; `rev` moves when either changes. */
function projectSession(s: TrainingSession) {
  return {
    id: s.id, rev: s.rev, detailsRev: s.detailsRev, kind: s.kind, origin: s.origin, status: s.status,
    tz: s.tz, startedAt: s.startedAt, endedAt: s.endedAt, title: s.details.title, rpe: s.details.rpe,
    activeKcal: s.details.activeKcal, distanceM: s.details.distanceM,
    sets: liveSets(s).map((set) => ({
      id: set.id, rev: set.rev, exercise: set.exercise, done: set.done, doneAt: set.doneAt,
      load: set.load, unit: set.unit, reps: set.reps, rpe: set.rpe, side: set.side,
      group: set.group, bodyweight: set.bodyweight, suggestion: set.suggestion,
    })),
  };
}

/** `client` is the caller's RLS client. Either read failing fails the whole answer. */
export async function trainingDay(client: SupabaseClient, userId: string, date: string) {
  const [day, training] = await Promise.all([
    previewDay(client, userId, date),
    sessionsOnDate(client, userId, date),
  ]);
  return {
    accountId: userId,
    date,
    day,
    training: { sessions: training.sessions.map(projectSession), unreadable: training.unreadable },
  };
}

export type TrainingDay = Awaited<ReturnType<typeof trainingDay>>;
