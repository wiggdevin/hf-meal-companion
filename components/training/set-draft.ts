/**
 * The fields of one set as typed text, and the figures they stand for. Pure. An empty field is a
 * figure the person did not give: it becomes null, never 0.
 */
import { parseFigure } from "@/lib/training/figures";
import type { SetDraft, TrainingPrefs } from "@/lib/training/device-prefs";
import { MAX_LOAD, type PriorPerformance, type TrainingSession, type TrainingSet } from "@/lib/training/schema";
import { exerciseKey, liveSets } from "@/lib/training/session";
import type { WeightUnit } from "@/lib/health/units";

type Figures = Pick<TrainingSet, "load" | "unit" | "reps" | "rpe" | "side" | "bodyweight">;
export type DraftErrors = { load: string | null; reps: string | null; rpe: string | null };

export function checkDraft(d: SetDraft): { figures: Figures; errors: DraftErrors; valid: boolean } {
  const load = parseFigure(d.load, { min: 0, max: MAX_LOAD });
  const reps = parseFigure(d.reps, { min: 0, max: 1000, step: 1 });
  const rpe = parseFigure(d.rpe, { min: 1, max: 10, step: 0.5 });
  const signed = d.kind === "assisted" && load.value ? -load.value : load.value;
  return {
    figures: { load: signed, unit: load.value === null ? null : d.unit, reps: reps.value, rpe: rpe.value,
      side: d.side, bodyweight: d.kind !== "weight" },
    errors: {
      load: load.valid ? null : `Enter a number from 0 to ${MAX_LOAD}, like 62.5.`,
      reps: reps.valid ? null : "Enter a whole number.",
      rpe: rpe.valid ? null : "Enter 1 to 10, in halves.",
    },
    valid: load.valid && reps.valid && rpe.valid,
  };
}

const text = (n: number | null) => (n === null ? "" : String(n));
export function draftOf(set: Figures & { exercise: string }, fallbackUnit: WeightUnit): SetDraft {
  return { exercise: set.exercise, load: set.load === null ? "" : text(Math.abs(set.load)), unit: set.unit ?? fallbackUnit,
    reps: text(set.reps), rpe: text(set.rpe), side: set.side,
    kind: !set.bodyweight ? "weight" : set.load !== null && set.load < 0 ? "assisted" : "bodyweight" };
}

/**
 * The next set of an exercise: what this session's last set of it had, on the screen for the person to
 * change. The effort stays empty, because it is judged after each set. A new exercise starts empty.
 */
export function nextDraft(session: TrainingSession, exercise: string, unit: WeightUnit): SetDraft {
  const last = liveSets(session).filter((s) => exerciseKey(s.exercise) === exerciseKey(exercise)).at(-1);
  return last ? { ...draftOf(last, unit), rpe: "" }
    : { exercise, load: "", unit, reps: "", rpe: "", side: null, kind: "weight" };
}

/** After a completed set: the other side of a one-sided exercise, with the effort empty again. */
export const afterSet = (d: SetDraft): SetDraft =>
  ({ ...d, rpe: "", side: d.side === null ? null : d.side === "left" ? "right" : "left" });

export function draftUnit(session: TrainingSession, prefs: TrainingPrefs, setting: WeightUnit | undefined): WeightUnit {
  const used = liveSets(session).findLast((s) => s.unit !== null)?.unit;
  return used ?? prefs.loadUnit ?? setting ?? "lb";
}

/** The number the next set of this exercise and side gets. */
export function nextSetNumber(session: TrainingSession, d: Pick<SetDraft, "exercise" | "side">): number {
  return liveSets(session).filter((s) => s.side === d.side && exerciseKey(s.exercise) === exerciseKey(d.exercise)).length + 1;
}

/** What was done last time for this set number, to fill the fields when the person asks for it. */
export function priorFigures(prior: PriorPerformance, side: SetDraft["side"], number: number): Figures {
  const peers = prior.sets.filter((s) => s.side === side);
  const of = peers.length > 0 ? peers : prior.sets;
  return of[Math.min(number, of.length) - 1];
}

/** The exercises of the session, in the order they were started, with their sets. */
export function setsByExercise(session: TrainingSession): { name: string; sets: TrainingSet[] }[] {
  const groups = new Map<string, { name: string; sets: TrainingSet[] }>();
  for (const set of liveSets(session)) {
    const key = exerciseKey(set.exercise);
    groups.set(key, { name: groups.get(key)?.name ?? set.exercise, sets: [...groups.get(key)?.sets ?? [], set] });
  }
  return [...groups.values()];
}
