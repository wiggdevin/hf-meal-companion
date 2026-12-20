/**
 * Server-side target recompute from authoritative `user_settings`. Conditional writes avoid burying
 * concurrent revisions; holds/minors unconditionally supersede paced (or kidney high-protein) rows.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { TARGET_FORMULA_NAME, deriveTargetRevision, targetSourceFor, type DeriveTargetRevisionInput } from "@/lib/profile/derive";
import { isProfileComplete } from "@/lib/profile/energy";
import type { TargetProfile } from "@/lib/api-types";
import type { Macros, Settings, TargetRevision } from "@/lib/types";
import { settingsProfileFromRow, type UserSettingsProfileRow } from "@/lib/sync/user-settings";
import { activeProfile, writeDerivedTargets, writeDerivedTargetsIfActive, writeRevisionCopy } from "@/lib/server/targets";
import { targetRevisionFromProfile } from "@/lib/targets/revision";
import { resolveAccountDay } from "@/lib/server/account-day";
import { fetchAllRows } from "@/lib/server/paged-read";
import { readTargetEligibility } from "@/lib/server/target-eligibility";
import { TargetBelowFloorError } from "@/lib/server/target-write-errors";
import { isMinorOn, paceAllowed, standardProtein, type TargetEligibility } from "@/lib/profile/rate-eligibility";

const SETTINGS_COLUMNS = [
  "rev,time_zone,height_cm,height_unit,weight_unit,birth_year,sex,body_fat_pct,body_fat_source",
  "body_fat_measured_on,weight_kg,activity_level,goal,goal_rate_bp_week,training_weekdays",
  "onboarded_at,meals_per_day,training_kcal,rest_kcal,protein_g",
].join(",");
const NUMERIC_KEYS = ["height_cm", "body_fat_pct", "weight_kg", "training_kcal", "rest_kcal", "protein_g", "rev", "goal_rate_bp_week"] as const;
const MAX_ROUNDS = 4;

type SettingsRow = UserSettingsProfileRow & { rev: number | null; training_kcal: number | null; rest_kcal: number | null; protein_g: number | string | null };
type Pins = { trainingKcal: number | null; restKcal: number | null; proteinG: number | null };
type Derived = ReturnType<typeof deriveTargetRevision>;
type RecomputeSkip =
  | "no_settings" | "not_onboarded" | "incomplete_profile" | "authoritative_formula"
  | "future_revision" | "pins_differ" | "adult_only" | "below_floor";
export type RecomputeOutcome =
  | { status: "skipped"; reason: RecomputeSkip; active: TargetProfile | null }
  | { status: "unchanged"; active: TargetProfile; expected: Derived }
  | { status: "would_write"; active: TargetProfile | null; expected: TargetRevision }
  | { status: "written"; active: TargetProfile | null; revision: TargetRevision; rounds: number }
  | { status: "unsettled"; active: TargetProfile | null; rounds: number };
export type RecomputeOptions = { today?: string; clientDay?: string | null; requestZone?: string | null; dryRun?: boolean };
type Supersede = { input: DeriveTargetRevisionInput; expected: Derived; fallback: TargetRevision | null } | { copy: TargetRevision };
type Plan =
  | { kind: "skip"; reason: RecomputeSkip; active: TargetProfile | null; today?: string }
  | { kind: "derive"; rev: number | null; active: TargetProfile | null; input: DeriveTargetRevisionInput; expected: Derived }
  | { kind: "neutralise"; active: TargetProfile | null; today: string; writes: Supersede[] };

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const eq = (a: unknown, b: unknown) => (a ?? null) === b;
const hasPace = (p: Pick<TargetProfile, "goal_rate_bp_week"> | null) => Number(p?.goal_rate_bp_week ?? 0) !== 0;
const pinsOf = (p: TargetProfile): Pins => ({ trainingKcal: num(p.pin_training_kcal), restKcal: num(p.pin_rest_kcal), proteinG: num(p.pin_protein_g) });
const samePins = (a: Pins, b: Pins) => a.trainingKcal === b.trainingKcal && a.restKcal === b.restKcal && a.proteinG === b.proteinG;
const sameMacros = (l: Macros | null | undefined, r: Macros) => !!l && (["kcal", "protein", "carbs", "fat"] as const).every((k) => Number(l[k]) === Number(r[k]));
const sameWeekdays = (l: number[] | null | undefined, r: readonly number[]) =>
  JSON.stringify([...(l ?? [])].sort((a, b) => a - b)) === JSON.stringify([...r].sort((a, b) => a - b));

function normalizeRow(raw: Record<string, unknown>): SettingsRow {
  const row = { ...raw } as SettingsRow & Record<string, unknown>;
  for (const key of NUMERIC_KEYS) row[key] = num(raw[key]);
  return row;
}

export function settingsFromRow(raw: SettingsRow | Record<string, unknown>, pins: Pins | null = null): Settings {
  const row = normalizeRow(raw as Record<string, unknown>);
  return {
    ...settingsProfileFromRow(row), trainingKcal: pins ? pins.trainingKcal : row.training_kcal,
    restKcal: pins ? pins.restKcal : row.rest_kcal, proteinG: pins ? pins.proteinG : num(row.protein_g),
    proteinLocked: true, slotTimes: {}, shiftMinutes: 0, changedAt: null,
  } as Settings;
}

export const localDate = (timeZone: string | null | undefined, now: Date = new Date()): string =>
  resolveAccountDay({ purpose: "localDate", storedZone: timeZone, now }).date;
export const weighInKgToKeep = (active: Pick<TargetProfile, "input_weight_source" | "input_weight_kg"> | null): number | null =>
  active?.input_weight_source === "weigh-in" ? num(active.input_weight_kg) : null;

async function readSettings(client: SupabaseClient, userId: string): Promise<SettingsRow | null> {
  const { data, error } = await client.from("user_settings").select(SETTINGS_COLUMNS).eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data ? normalizeRow(data as unknown as Record<string, unknown>) : null;
}

// Pages past the 1,000-row cap (highest rev per date) so no scheduled paced revision hides from a hold.
async function futureRevisions(client: SupabaseClient, userId: string, after: string): Promise<TargetProfile[]> {
  const data = await fetchAllRows<TargetProfile>((from, to) => client.from("target_profiles").select("*")
    .eq("user_id", userId).gt("effective_from", after).order("effective_from", { ascending: true })
    .order("rev", { ascending: false }).order("id", { ascending: true }).range(from, to) as unknown as PromiseLike<{
      data: TargetProfile[] | null; error: { message: string } | null }>);
  const byDate = new Map<string, TargetProfile>();
  for (const row of data) if (!byDate.has(row.effective_from) || row.rev > byDate.get(row.effective_from)!.rev) byDate.set(row.effective_from, row);
  return [...byDate.values()].sort((a, b) => (a.effective_from < b.effective_from ? -1 : 1));
}

function revisionMatches(active: TargetProfile, expected: Derived): boolean {
  const { inputs, pins, floors, seed } = expected;
  // RPC derives floor numbers from stored weight/height/goal, so only kcal_min_source is compared.
  return eq(active.formula_name, inputs.formulaName) && eq(active.target_source, expected.source)
    && sameMacros(active.training_macros, expected.training) && sameMacros(active.rest_macros, expected.rest)
    && num(active.pin_training_kcal) === pins.trainingKcal && num(active.pin_rest_kcal) === pins.restKcal && num(active.pin_protein_g) === pins.proteinG
    && Math.abs(Number(active.input_weight_kg) - inputs.weightKg) < 0.001 && eq(active.input_weight_source, inputs.weightSource)
    && sameWeekdays(active.input_training_weekdays, inputs.trainingWeekdays)
    && eq(active.input_activity_level, inputs.activity) && eq(active.input_goal, inputs.goal)
    && Number(active.goal_rate_bp_week ?? 0) === Number(inputs.goalRateBpWeek ?? 0) && eq(active.kcal_min_source, floors.kcalMinSource)
    && num(active.initial_tdee_kcal) === seed.initialTdeeKcal && num(active.bmr_kcal) === seed.bmrKcal
    && eq(active.bmr_method, seed.bmrMethod) && eq(active.activity_model_version, seed.activityModelVersion)
    && eq(active.derivation_version, seed.derivationVersion);
}

const proteinOf = (p: TargetProfile): number => {
  const days = [p.training_macros?.protein, p.rest_macros?.protein].map(num).filter((v): v is number => v !== null);
  return days.length > 0 ? Math.max(...days) : num(p.protein_g) ?? 0;
};
const paceClearedCopy = (profile: TargetProfile, date: string): TargetRevision | null => {
  const parsed = targetRevisionFromProfile(profile);
  return parsed?.floors ? { ...parsed, effectiveFrom: date, inputs: { ...parsed.inputs, effectiveDate: date, goalRateBpWeek: 0 } } : null;
};
const deriveInput = (
  row: SettingsRow, settings: Settings, profile: TargetProfile | null,
  today: string, eligibility: TargetEligibility, supersedeForMinor = false,
): DeriveTargetRevisionInput => ({
  settings, latestWeighInKg: weighInKgToKeep(profile), today, trainingWeekdays: row.training_weekdays ?? [],
  source: targetSourceFor(settings), eligibility, ...(supersedeForMinor ? { supersedeForMinor: true } : {}),
});

async function supersedeWrites(
  client: SupabaseClient, userId: string, row: SettingsRow, birthYear: number | null, today: string,
  eligibility: TargetEligibility, candidates: { profile: TargetProfile; date: string }[],
): Promise<Supersede[] | "incomplete_profile"> {
  const writes: Supersede[] = [];
  for (const { profile, date } of candidates) {
    const dated = date === today ? eligibility : await readTargetEligibility(client, userId, date);
    const minorOn = isMinorOn(birthYear, date) || dated.minor;
    if (!minorOn && paceAllowed(dated)) continue;
    const settings = settingsFromRow(row, pinsOf(profile));
    if (!isProfileComplete(settings)) {
      if (!hasPace(profile)) continue;
      const copy = paceClearedCopy(profile, date);
      if (!copy) return "incomplete_profile";
      writes.push({ copy });
      continue;
    }
    const input = deriveInput(row, settings, profile, date, dated, minorOn);
    const expected = deriveTargetRevision(input);
    const proteinAbove = standardProtein(dated) && proteinOf(profile) > Math.max(expected.training.protein, expected.rest.protein);
    if (hasPace(profile) || proteinAbove) writes.push({ input, expected, fallback: hasPace(profile) ? paceClearedCopy(profile, date) : null });
  }
  return writes;
}

async function plan(client: SupabaseClient, userId: string, todayOverride?: string, hints: Pick<RecomputeOptions, "clientDay" | "requestZone"> = {}): Promise<Plan> {
  const row = await readSettings(client, userId);
  if (!row) return { kind: "skip", reason: "no_settings", active: null };
  const today = todayOverride ?? resolveAccountDay({
    purpose: "target recompute", clientDay: hints.clientDay, storedZone: row.time_zone, requestZone: hints.requestZone,
  }).date;
  const active = await activeProfile(client, userId, today);
  if (!row.onboarded_at) return { kind: "skip", reason: "not_onboarded", active, today };
  const eligibility = await readTargetEligibility(client, userId, today);
  const birthYear = settingsFromRow(row).birthYear;
  const minor = isMinorOn(birthYear, today) || eligibility.minor;
  const future = await futureRevisions(client, userId, today);
  if (minor || !paceAllowed(eligibility)) {
    const candidates = [...(active ? [{ profile: active, date: today }] : []), ...future.map((profile) => ({ profile, date: profile.effective_from }))];
    const writes = await supersedeWrites(client, userId, row, birthYear ?? null, today, eligibility, candidates);
    if (writes === "incomplete_profile") return { kind: "skip", reason: "incomplete_profile", active, today };
    if (writes.length > 0) return { kind: "neutralise", active, today, writes };
    if (minor) return { kind: "skip", reason: "adult_only", active, today };
  }
  if (active && (active.formula_name !== TARGET_FORMULA_NAME || (active.target_source !== "derived" && active.target_source !== "manual"))) {
    return { kind: "skip", reason: "authoritative_formula", active, today };
  }
  const pins = active ? pinsOf(active) : null;
  const rowPins: Pins = { trainingKcal: row.training_kcal, restKcal: row.rest_kcal, proteinG: num(row.protein_g) };
  if (pins && (rowPins.trainingKcal !== null || rowPins.restKcal !== null || rowPins.proteinG !== null) && !samePins(pins, rowPins)) {
    return { kind: "skip", reason: "pins_differ", active, today };
  }
  const settings = settingsFromRow(row, pins);
  if (!isProfileComplete(settings)) return { kind: "skip", reason: "incomplete_profile", active, today };
  if (future.length > 0) return { kind: "skip", reason: "future_revision", active, today };
  const input = deriveInput(row, settings, active, today, eligibility);
  return { kind: "derive", rev: row.rev, active, input, expected: deriveTargetRevision(input) };
}

export async function recomputeDerivedTarget(client: SupabaseClient, userId: string, options: RecomputeOptions = {}): Promise<RecomputeOutcome> {
  let written: { revision: TargetRevision; rounds: number; byHold: boolean } | null = null;
  let today = options.today;
  const settled = async (): Promise<RecomputeOutcome> => ({
    status: "written", active: await activeProfile(client, userId, today), revision: written!.revision, rounds: written!.rounds,
  });
  for (let round = 1; round <= MAX_ROUNDS + 1; round += 1) {
    const next = await plan(client, userId, today, round <= MAX_ROUNDS ? options : undefined);
    today ??= next.kind === "derive" ? next.input.today : next.today;
    if (next.kind === "skip") {
      return written && (written.byHold || next.reason === "future_revision" || next.reason === "adult_only")
        ? settled() : { status: "skipped", reason: next.reason, active: next.active };
    }
    if (next.kind === "derive" && next.active && revisionMatches(next.active, next.expected)) {
      return written ? settled() : { status: "unchanged", active: next.active, expected: next.expected };
    }
    if (round > MAX_ROUNDS) return { status: "unsettled", active: await activeProfile(client, userId, today), rounds: MAX_ROUNDS };
    if (next.kind === "neutralise") {
      if (options.dryRun) {
        const first = next.writes[0];
        return { status: "would_write", active: next.active, expected: "copy" in first ? first.copy : first.expected };
      }
      // Unconditional writes: a 0 pace is the safe side of any concurrent race.
      let last: TargetRevision | null = null;
      for (const write of next.writes) {
        if ("copy" in write) { last = await writeRevisionCopy(userId, write.copy); continue; }
        try { last = await writeDerivedTargets(client, userId, write.input); }
        catch (e) {
          if (!(e instanceof TargetBelowFloorError) || !write.fallback) throw e;
          last = await writeRevisionCopy(userId, write.fallback);
        }
      }
      if (last) written = { revision: last, rounds: round, byHold: true };
      continue;
    }
    if (options.dryRun) return { status: "would_write", active: next.active, expected: next.expected };
    try {
      const revision = await writeDerivedTargetsIfActive(client, userId, next.input, next.active?.id ?? null, next.rev);
      if (revision) written = { revision, rounds: round, byHold: false };
    } catch (e) {
      if (e instanceof TargetBelowFloorError) return { status: "skipped", reason: "below_floor", active: next.active };
      throw e;
    }
  }
  return { status: "unsettled", active: await activeProfile(client, userId, today), rounds: MAX_ROUNDS };
}

/** Best-effort recompute after a hold-affecting rule write; failures are logged for the next settings op. */
export async function recomputeAfterHoldChange(client: SupabaseClient, userId: string, purpose: string): Promise<void> {
  try { await recomputeDerivedTarget(client, userId); }
  catch (e) { console.error(`${purpose}: target recompute for ${userId} failed: ${e instanceof Error ? e.message : "unknown"}`); }
}
