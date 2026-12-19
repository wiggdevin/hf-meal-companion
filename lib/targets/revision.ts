import type { TargetProfile } from "@/lib/api-types";
import { localIsoDate, todayIso } from "@/lib/settings/date";
import {
  KCAL_MIN_SOURCES, type ActiveTargetProfile, type KcalMinSource, type Macros, type Settings,
  type TargetRevision, type TargetRevisionFloors, type TargetSeed,
} from "@/lib/types";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const TARGET_HISTORY_LIMIT = 180;
const kcalMinSource = (v: unknown): KcalMinSource =>
  typeof v === "string" && (KCAL_MIN_SOURCES as readonly string[]).includes(v) ? v as KcalMinSource : "legacy_default";
const strictNumber = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string" || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const numWhere = (v: unknown, ok: (n: number) => boolean) => { const n = strictNumber(v); return n !== null && ok(n) ? n : null; };
const positive = (v: unknown) => numWhere(v, (n) => n > 0);
const nonNegative = (v: unknown) => numWhere(v, (n) => n >= 0);
function macros(v: unknown): Macros | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const r = v as Record<string, unknown>;
  const [kcal, protein, carbs, fat] = [positive(r.kcal), positive(r.protein), nonNegative(r.carbs), nonNegative(r.fat)];
  return kcal === null || protein === null || carbs === null || fat === null ? null : { kcal, protein, carbs, fat };
}
const pin = (v: unknown): { ok: true; value: number | null } | { ok: false } => {
  if (v == null) return { ok: true, value: null };
  const n = positive(v);
  return n === null ? { ok: false } : { ok: true, value: n };
};
const weekdays = (v: unknown): number[] | null => {
  if (!Array.isArray(v)) return null;
  const days = v.map(strictNumber);
  return days.every((d): d is number => d !== null && Number.isInteger(d) && d >= 0 && d <= 6) ? days : null;
};
/** All five seed columns or none. */
export function targetSeedFromProfile(p: TargetProfile): TargetSeed | null {
  const initialTdeeKcal = positive(p.initial_tdee_kcal);
  const bmrKcal = positive(p.bmr_kcal);
  if (initialTdeeKcal === null || bmrKcal === null || (p.bmr_method !== "mifflin" && p.bmr_method !== "katch")
    || !p.activity_model_version || !p.derivation_version) return null;
  return {
    initialTdeeKcal, bmrKcal, bmrMethod: p.bmr_method,
    activityModelVersion: p.activity_model_version, derivationVersion: p.derivation_version,
  };
}

function revisionFloors(p: TargetProfile): TargetRevisionFloors | undefined {
  const [kcalMin, proteinGMin, fatGMin, carbGMin] =
    [nonNegative(p.kcal_min), nonNegative(p.protein_g_min), nonNegative(p.fat_g_min), nonNegative(p.carb_g_min)];
  if (kcalMin === null || proteinGMin === null || fatGMin === null || carbGMin === null) return undefined;
  return { kcalMin, kcalMinSource: kcalMinSource(p.kcal_min_source), proteinGMin, fatGMin, carbGMin };
}
/** Strict parse: any malformed numeric field rejects the row (null -> needs_profile). */
export function targetRevisionFromProfile(p: TargetProfile): TargetRevision | null {
  const training = macros(p.training_macros);
  const rest = macros(p.rest_macros);
  const weightKg = positive(p.input_weight_kg);
  const trainingWeekdays = weekdays(p.input_training_weekdays);
  const revision = strictNumber(p.rev);
  if (!training || !rest || !p.target_source || !p.input_weight_source || weightKg === null || !trainingWeekdays
    || revision === null || !Number.isInteger(revision)
    || typeof p.effective_from !== "string" || !ISO_DATE.test(p.effective_from)
    || !p.input_activity_level || !p.input_goal || !p.formula_name) return null;
  const [pinT, pinR, pinP] = [pin(p.pin_training_kcal), pin(p.pin_rest_kcal), pin(p.pin_protein_g)];
  if (!pinT.ok || !pinR.ok || !pinP.ok) return null;
  const goalRateBpWeek = p.goal_rate_bp_week == null ? 0 : strictNumber(p.goal_rate_bp_week);
  if (goalRateBpWeek === null) return null;
  const floors = revisionFloors(p);
  return {
    id: p.id, revision, source: p.target_source, effectiveFrom: p.effective_from, training, rest,
    pins: { trainingKcal: pinT.value, restKcal: pinR.value, proteinG: pinP.value },
    inputs: {
      effectiveDate: p.effective_from, weightKg, weightSource: p.input_weight_source, trainingWeekdays,
      activity: p.input_activity_level, goal: p.input_goal, goalRateBpWeek, formulaName: p.formula_name,
    },
    ...(floors ? { floors } : {}),
    seed: targetSeedFromProfile(p),
  };
}
type DatedRevision = Pick<TargetRevision, "effectiveFrom" | "revision">;
const compareRevisions = (a: DatedRevision, b: DatedRevision) =>
  a.effectiveFrom !== b.effectiveFrom ? (a.effectiveFrom < b.effectiveFrom ? -1 : 1) : a.revision - b.revision;
const isDatedRevision = (v: ActiveTargetProfile | TargetRevision | null | undefined): v is TargetRevision =>
  !!v && typeof v.revision === "number" && typeof v.effectiveFrom === "string" && ISO_DATE.test(v.effectiveFrom);
const datedCurrent = (s: Pick<Settings, "activeTargetProfile">): TargetRevision[] =>
  isDatedRevision(s.activeTargetProfile) ? [s.activeTargetProfile] : [];
const sameJson = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const soundMacros = (m: Macros | undefined) =>
  !!m && [m.kcal, m.protein, m.carbs, m.fat].every(Number.isFinite)
  && m.kcal > 0 && m.protein > 0 && m.carbs >= 0 && m.fat >= 0;
const soundRevision = (r: TargetRevision) => soundMacros(r.training) && soundMacros(r.rest);
const samePins = (s: Settings, r: TargetRevision) =>
  s.trainingKcal === r.pins.trainingKcal && s.restKcal === r.pins.restKcal && s.proteinG === r.pins.proteinG;
/** One entry per effective date (highest rev wins; later arg breaks ties), oldest first, capped. */
export function mergeTargetHistory(
  history: readonly TargetRevision[] | null | undefined,
  revisions: readonly TargetRevision[],
): TargetRevision[] {
  const byDate = new Map<string, TargetRevision>();
  for (const r of [...(history ?? []), ...revisions]) {
    if (!isDatedRevision(r)) continue;
    const held = byDate.get(r.effectiveFrom);
    if (!held || compareRevisions(held, r) <= 0) byDate.set(r.effectiveFrom, r);
  }
  return [...byDate.values()].sort(compareRevisions).slice(-TARGET_HISTORY_LIMIT);
}
/** Latest revision with effectiveFrom <= date (history must be ascending), or null before first. */
export function revisionInForce(history: readonly TargetRevision[], date: string): TargetRevision | null {
  let selected: TargetRevision | null = null;
  for (const r of history) {
    if (r.effectiveFrom > date) break;
    selected = r;
  }
  return selected;
}

function earliestEffective(
  ...lists: (readonly (TargetRevision | ActiveTargetProfile)[] | null | undefined)[]
): string | null {
  let earliest: string | null = null;
  for (const list of lists) for (const r of list ?? []) {
    if (isDatedRevision(r) && (earliest === null || r.effectiveFrom < earliest)) earliest = r.effectiveFrom;
  }
  return earliest;
}
/** Boundary revision for dates in [since, oldest kept); null before `since` (needs_profile). */
function revisionOn(history: readonly TargetRevision[], since: string | null | undefined, date: string): TargetRevision | null {
  const selected = revisionInForce(history, date);
  if (selected || history.length === 0) return selected;
  return since && since <= date ? history[0] : null;
}

function withTargetHistory(settings: Settings, history: TargetRevision[], today: string, earliest: string | null): Settings {
  const since = history.length === 0 ? null
    : earliest !== null && earliest < history[0].effectiveFrom ? earliest : history[0].effectiveFrom;
  const next = revisionOn(history, since, today);
  const historyChanged = !sameJson(settings.targetHistory ?? [], history) || (settings.targetHistorySince ?? null) !== since;
  if (!next) {
    if (settings.activeTargetProfile && typeof settings.activeTargetProfile.revision === "number") {
      return {
        ...settings, targetHistory: history, targetHistorySince: since,
        activeTargetProfile: null, trainingKcal: null, restKcal: null, proteinG: null,
      };
    }
    return historyChanged ? { ...settings, targetHistory: history, targetHistorySince: since } : settings;
  }
  if (sameJson(settings.activeTargetProfile, next) && samePins(settings, next)) {
    return historyChanged ? { ...settings, targetHistory: history, targetHistorySince: since } : settings;
  }
  return {
    ...settings, targetHistory: history, targetHistorySince: since,
    trainingKcal: next.pins.trainingKcal, restKcal: next.pins.restKcal, proteinG: next.pins.proteinG,
    activeTargetProfile: next,
  };
}
/** Target revisions use the device's local calendar day (never UTC). */
export function targetDayFor(now: Date = new Date()): string {
  return localIsoDate(now);
}
/** Merge server revisions into history and select the revision in force on `today`. */
export function settingsWithTargetRevisions(
  settings: Settings,
  revisions: readonly TargetRevision[],
  today: string = todayIso(),
): Settings {
  const current = datedCurrent(settings);
  const history = mergeTargetHistory(mergeTargetHistory(settings.targetHistory, current), revisions);
  const known = earliestEffective(settings.targetHistory, current, revisions);
  const earliest = [settings.targetHistorySince ?? null, known].filter((d): d is string => d !== null).sort()[0] ?? null;
  return withTargetHistory(settings, history, today, earliest);
}

export function settingsWithTargetRevision(
  settings: Settings, revision: TargetRevision, today: string = todayIso(),
): Settings {
  return settingsWithTargetRevisions(settings, [revision], today);
}
/** Rebuild cache from full mirror; keep sound cached revisions whose id is not yet in `heldIds`. */
export function settingsFromTargetMirror(
  settings: Settings,
  mirrored: readonly TargetRevision[],
  today: string = todayIso(),
  heldIds: Iterable<string> = [],
): Settings {
  const held = new Set(heldIds);
  for (const r of mirrored) if (r.id) held.add(r.id);
  const awaitingPull = mergeTargetHistory(settings.targetHistory, datedCurrent(settings))
    .filter((c) => !!c.id && !held.has(c.id) && soundRevision(c));
  return withTargetHistory(settings, mergeTargetHistory(awaitingPull, mirrored), today,
    earliestEffective(awaitingPull, mirrored));
}

export function settingsWithoutTargetRevision(settings: Settings, id: string, today: string = todayIso()): Settings {
  const without = (list: readonly TargetRevision[]) => list.filter((r) => r.id !== id);
  const all = mergeTargetHistory(settings.targetHistory, datedCurrent(settings));
  const removed = all.find((r) => r.id === id);
  if (!removed) return settings;
  const earliest = settings.targetHistorySince && settings.targetHistorySince !== removed.effectiveFrom
    ? settings.targetHistorySince : null;
  if (!isDatedRevision(settings.activeTargetProfile)) {
    const history = without(settings.targetHistory ?? []);
    return { ...settings, targetHistory: history, targetHistorySince: history.length === 0 ? null : earliest ?? history[0].effectiveFrom };
  }
  return withTargetHistory(settings, without(all), today, earliest);
}
/** Revision in force on `date` (null for unsaved previews or before the first revision). */
export function targetRevisionOn(
  settings: Pick<Settings, "activeTargetProfile" | "targetHistory"> & Partial<Pick<Settings, "targetHistorySince">>,
  date: string | undefined,
): ActiveTargetProfile | null {
  const current = settings.activeTargetProfile;
  if (current && typeof current.revision !== "number") return null;
  if (!date) return current ?? null;
  const known = mergeTargetHistory(settings.targetHistory, datedCurrent(settings));
  return known.length > 0 ? revisionOn(known, settings.targetHistorySince, date) : current ?? null;
}
