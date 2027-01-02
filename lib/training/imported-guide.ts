import type { ProgramDoc } from "@/lib/training/program-builder";
import type { DayGuide, ExerciseTarget } from "@/lib/training/program-library";
import { exerciseKey } from "@/lib/training/shared";

/** Provenance is only for import-specific rules and id reuse. Existing imports predate the marker. */
export function isRoutineProgram(doc: ProgramDoc) {
  return doc.origin === "health-routine" || (doc.sourceTitle === "Imported routine" &&
    doc.days.some(d => d.guide.mode === "lift" && Array.isArray(d.guide.targets) && d.guide.targets.length > 0));
}

export const setsInWeek = (sets: number, week: number) => week === 1 ? Math.min(sets, 2) : sets;

export const weekAdvice = [
  { title: "Find your starting weight", detail: "Up to two sets each. Leave two good reps in reserve." },
  { title: "Build consistency", detail: "Use the full sets if comfortable. Add reps before load." },
  { title: "Check the last two lifts", detail: "Consider more weight only after two comfortable sessions at the top of the range." },
  { title: "Review recovery", detail: "Compare effort and form. If fatigue persists, drop a set or take a rest day." },
];

/** A program can be read from an older phone. Keep unrecognized fields out of the live exercise guide. */
function valid(target: ExerciseTarget) {
  return target && typeof target.name === "string" && [target.sets, target.low, target.high].every((n) => Number.isSafeInteger(n) && n > 0)
    && target.low <= target.high && ["reps", "seconds", "per side"].includes(target.unit);
}
export function importedGuide(guide: DayGuide, week: number): DayGuide | null {
  if (guide.mode !== "lift" || !Array.isArray(guide.targets) || !guide.targets.length || !guide.targets.every(valid)) return null;
  return { ...guide, targets: guide.targets.map((x) => ({ ...x, sets: setsInWeek(x.sets, week) })) };
}

/** An exercise added on the fly has no imported target. Don’t assign it someone else’s sets. */
export function guideForExercise(day: DayGuide | undefined, name: string): DayGuide | undefined {
  if (day?.mode !== "lift" || !day.targets) return day;
  const target = Array.isArray(day.targets) && day.targets.find((x) => valid(x) && exerciseKey(x.name) === exerciseKey(name));
  if (!target) return undefined;
  const { sets, low, high, unit } = target;
  const suffix = unit === "seconds" ? " s" : unit === "per side" ? " each side" : "";
  return { ...day, sets, reps: (low === high ? String(low) : `${low}–${high}`) + suffix, targetUnit: unit };
}
