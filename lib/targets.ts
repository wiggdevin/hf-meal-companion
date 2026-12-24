/** Resolve the effective server target revision for a date (no numeric fallback). */
import type { DayType, Macros, Settings } from "./types";
import { deriveTargetRevision } from "./profile/derive";
import type { TargetEligibility } from "./profile/rate-eligibility";
import { dayTypeFor } from "./plan";
import { localIsoDate } from "./settings/date";
import { targetRevisionOn } from "./targets/revision";
export type ResolvedTargets = { macros: Macros; pinned: boolean };
type TargetSettings = Pick<Settings, "activeTargetProfile" | "targetHistory">
  & Partial<Pick<Settings, "targetHistorySince">>;
export const categoryFor = (dayType: DayType): "training" | "rest" => (dayType === "rest" ? "rest" : "training");
export function resolveTargets(dayType: DayType, settings: TargetSettings, date?: string): ResolvedTargets | null {
  const current = targetRevisionOn(settings, date);
  if (!current || typeof current.revision !== "number") return null;
  const pins = current.pins;
  return {
    macros: current[categoryFor(dayType)],
    pinned: Boolean(pins && (pins.trainingKcal !== null || pins.restKcal !== null || pins.proteinG !== null)),
  };
}
export function targetDayType(
  date: string, override: DayType | undefined,
  settings: Pick<Settings, "activeTargetProfile" | "targetHistory" | "trainingWeekdays">
    & Partial<Pick<Settings, "targetHistorySince">>,
): DayType {
  return dayTypeFor(date, override, {
    trainingWeekdays: targetRevisionOn(settings, date)?.inputs?.trainingWeekdays ?? settings.trainingWeekdays,
  });
}
export function applyDerivedProfile(
  settings: Settings, today: Date, latestWeighInKg?: number | null,
  trainingWeekdays: readonly number[] = settings.trainingWeekdays ?? [], eligibility?: TargetEligibility,
): Settings {
  const { revision: _r, id: _i, ...candidate } = deriveTargetRevision({
    settings, latestWeighInKg: latestWeighInKg ?? null, today: localIsoDate(today),
    trainingWeekdays, ...(eligibility ? { eligibility } : {}),
    source: settings.trainingKcal !== null || settings.restKcal !== null || settings.proteinG !== null ? "manual" : "derived",
  });
  void _r; void _i;
  return { ...settings, activeTargetProfile: candidate };
}
