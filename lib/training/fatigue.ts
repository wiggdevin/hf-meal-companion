import type { SetDraft } from "./device-prefs";
import { guideForExercise } from "./imported-guide";
import type { DayGuide } from "./program-library";
import { repRange } from "./progression";
import type { TrainingSession } from "./schema";
import { restRemainingMs } from "./shared";

const less = (n: number) => Math.max(1, n - 1);
export const extraRest = (seconds: number) => Math.min(3600, seconds + 30);

/** Only the remaining asks change. Set history, printed programs, weight, and the person's preferences are untouched. */
export function easierGuide(guide: DayGuide | undefined, rest: number): DayGuide | undefined {
  if (!guide || guide.mode === "distance") return guide;
  if (guide.mode === "interval") return { ...guide, rounds: less(guide.rounds), restSeconds: extraRest(guide.restSeconds) };
  const range = repRange(guide);
  return { ...guide, sets: less(guide.sets), restSeconds: rest, reps: range ? String(less(range.low)) : guide.reps,
    targets: guide.targets?.map(t => {
      const low = t.unit === "seconds" ? t.low : less(t.low);
      return { ...t, sets: less(t.sets), low, high: low };
    }) };
}

/** Never replace a lower typed count with a higher one or turn seconds into reps. */
export function easierDraft(draft: SetDraft, easier: DayGuide | undefined): SetDraft {
  const guide = guideForExercise(easier, draft.exercise);
  const target = repRange(guide)?.low;
  if (guide && !target) return draft;
  const before = Number(draft.reps);
  if (draft.reps && (!Number.isSafeInteger(before) || before < 1)) return draft;
  const reps = target ? Math.min(before || target, target) : before ? less(before) : null;
  return reps ? { ...draft, reps: String(reps) } : draft;
}

export type RestChange = { original: string; extended: string };
/** Only an active timer can be extended. Undo will never cut short a subsequent set's timer. */
export function extendRest(s: TrainingSession, now: Date): RestChange | null {
  const left = Math.ceil(restRemainingMs(s, now) / 1000);
  if (!s.rest || left <= 0 || left >= 3600) return null;
  return { original: s.rest.endsAt, extended: new Date(+now + extraRest(left)*1000).toISOString() };
}
