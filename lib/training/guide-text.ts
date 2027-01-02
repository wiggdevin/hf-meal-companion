import type { DayGuide } from "@/lib/training/program-library";

/** How a day of the program is done, in the words that Train shows. Apart from the library, so that the coach can say it without loading that. */
export function guideSummary(guide: DayGuide): string {
  if (guide.mode === "lift" && guide.targets && !guide.targetUnit) return `Targets by exercise · rest ${guide.restSeconds} s`;
  if (guide.mode === "lift") return `${guide.sets} × ${guide.reps} · rest ${guide.restSeconds} s`;
  if (guide.mode === "distance") return "a distance for each date, shown on Train";
  if (guide.holdOnly) return `${guide.rounds} × ${guide.workSeconds} s holds`;
  return guide.workSeconds >= 600
    ? `${Math.round(guide.workSeconds / 60)} min steady`
    : `${guide.rounds} rounds · ${guide.workSeconds} s work / ${guide.restSeconds} s rest`;
}
