/** Target reads and the single server-checked write path; all writes go through target-writes.ts RPCs. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { deriveTargetRevision, isOwnTarget, targetSourceFor, type DeriveTargetRevisionInput } from "@/lib/profile/derive";
import type { Goal, TargetRevision, TargetSeed } from "@/lib/types";
import { authoredDays, percentToGrams, resolveProfileMacros, validatePercentProfile, type MacroFloors } from "@/lib/targets/percent";
import type { TargetProfile, TargetsRequest, TargetsResponse } from "@/lib/api-types";
import { targetRevisionFromProfile, targetSeedFromProfile } from "@/lib/targets/revision";
import { ACCOUNT_DAY_LAST_RESORT_ZONE, accountDay, isoDateIn } from "@/lib/server/account-day";
import { readTargetEligibility } from "@/lib/server/target-eligibility";
import { floorProfileOf } from "@/lib/server/target-floor-profile";
import { AdultOnlyError, paceAllowed, type TargetEligibility } from "@/lib/profile/rate-eligibility";
import { RATE_PRESETS_BP, validateRate } from "@/lib/profile/rate-goal";
import { rpcWriteTargetRevisionChecked, rpcWriteTargetRevisionIfActiveChecked, rpcWriteTargetRevisionOverChecked } from "@/lib/server/target-writes";
import { invalidMacrosError, mapTargetWriteError } from "@/lib/server/target-write-errors";

export { targetRevisionFromProfile } from "@/lib/targets/revision";
export { TargetBelowFloorError, mapTargetWriteError } from "@/lib/server/target-write-errors";
export type TargetRevisionWrite = { operation: "derive"; input: DeriveTargetRevisionInput; requestId?: string };

export class FloorViolationError extends HttpError {
  constructor(code: string, message: string, public readonly minProteinPct: number, public readonly minFatPct: number) {
    super(422, code, message);
    this.name = "FloorViolationError";
  }
}

/** UTC date matching Postgres current_date; target reads default to accountDay instead. */
export const today = (now: Date = new Date()): string => isoDateIn(ACCOUNT_DAY_LAST_RESORT_ZONE, now);

const needProfile = () => new HttpError(409, "targets_need_profile", "Finish your profile before changing targets");
const floorsOf = (p: TargetProfile): MacroFloors => ({
  kcalMin: p.kcal_min, proteinGMin: Number(p.protein_g_min), fatGMin: Number(p.fat_g_min), carbGMin: Number(p.carb_g_min),
});
const seedColumns = (seed: TargetSeed | null) => ({
  initial_tdee_kcal: seed?.initialTdeeKcal ?? null, bmr_kcal: seed?.bmrKcal ?? null, bmr_method: seed?.bmrMethod ?? null,
  activity_model_version: seed?.activityModelVersion ?? null, derivation_version: seed?.derivationVersion ?? null,
});
const requireRevision = (row: TargetProfile | undefined, msg = "Target authority returned an incomplete revision"): TargetRevision => {
  const persisted = row ? targetRevisionFromProfile(row) : null;
  if (!persisted) throw new Error(msg);
  return persisted;
};
// Minima and kcal_min_source are computed server-side by the RPC from the account's own profile.
const revisionPayload = (rev: TargetRevision, effectiveFrom = rev.effectiveFrom, requestId?: string, settings?: DeriveTargetRevisionInput["settings"]) => ({
  effective_from: effectiveFrom, target_source: rev.source, training_macros: rev.training, rest_macros: rev.rest,
  pin_training_kcal: rev.pins.trainingKcal, pin_rest_kcal: rev.pins.restKcal, pin_protein_g: rev.pins.proteinG,
  input_weight_kg: rev.inputs.weightKg, input_weight_source: rev.inputs.weightSource,
  input_training_weekdays: rev.inputs.trainingWeekdays, input_activity_level: rev.inputs.activity,
  input_goal: rev.inputs.goal, goal_rate_bp_week: rev.inputs.goalRateBpWeek, formula_name: rev.inputs.formulaName,
  ...seedColumns(rev.seed ?? null), ...(requestId ? { request_id: requestId } : {}), ...(settings ? { floor_profile: floorProfileOf(settings) } : {}),
});
const writeRevisionRow = async (userId: string, payload: Record<string, unknown>): Promise<TargetProfile> => {
  const { data, error } = await rpcWriteTargetRevisionChecked(userId, payload);
  if (error) throw mapTargetWriteError(error);
  return data as TargetProfile;
};
// Reads stored holds/birth date on the revision date so request bodies can never bypass adult/pace checks.
async function deriveForWrite(client: SupabaseClient, userId: string, rawInput: DeriveTargetRevisionInput, preserveSource = false) {
  const eligibility = rawInput.eligibility ?? await readTargetEligibility(client, userId, rawInput.today);
  const source = preserveSource ? (rawInput.source ?? targetSourceFor(rawInput.settings)) : targetSourceFor(rawInput.settings);
  return { revision: deriveTargetRevision({ ...rawInput, eligibility, source }), settings: rawInput.settings };
}

/** Active revision on `effectiveOn`, defaulting to the account's local day. */
export async function activeProfile(client: SupabaseClient, userId: string, effectiveOn?: string): Promise<TargetProfile | null> {
  effectiveOn ??= (await accountDay(client, userId, { purpose: "activeProfile" })).date;
  const scoped = client.from("target_profiles").select("*").eq("user_id", userId);
  // Bounded in-memory adapters may omit range operators; returning null avoids surfacing future rows.
  if (typeof scoped.lte !== "function") return null;
  const { data, error } = await scoped.lte("effective_from", effectiveOn)
    .order("effective_from", { ascending: false }).order("rev", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return (data as TargetProfile | null) ?? null;
}

export async function writeDerivedTargets(client: SupabaseClient, userId: string, rawInput: DeriveTargetRevisionInput, requestId?: string): Promise<TargetRevision> {
  const { revision, settings } = await deriveForWrite(client, userId, rawInput);
  return requireRevision(await writeRevisionRow(userId, revisionPayload(revision, undefined, requestId, settings)));
}

/** Server-recompute only: pace-cleared copy of an active revision when the profile cannot derive. */
export async function writeRevisionCopy(userId: string, revision: TargetRevision): Promise<TargetRevision> {
  const f = revision.floors;
  if (!f) throw new Error("A pace-cleared copy needs the revision's minima");
  return requireRevision(await writeRevisionRow(userId, {
    ...revisionPayload(revision, revision.effectiveFrom), floor_exempt: "pace_cleared_copy",
    kcal_min: f.kcalMin, protein_g_min: f.proteinGMin, fat_g_min: f.fatGMin, carb_g_min: f.carbGMin, kcal_min_source: f.kcalMinSource,
  }));
}

export async function writeDerivedTargetsIfActive(
  client: SupabaseClient, userId: string, rawInput: DeriveTargetRevisionInput, expectedActiveId: string | null, expectedSettingsRev: number | null = null, requestId?: string,
): Promise<TargetRevision | null> {
  const { revision, settings } = await deriveForWrite(client, userId, rawInput, true);
  const { data, error } = await rpcWriteTargetRevisionIfActiveChecked(
    userId, revisionPayload(revision, undefined, requestId, settings), expectedActiveId, expectedSettingsRev);
  if (error) throw mapTargetWriteError(error);
  return (data as { conflict?: unknown } | null)?.conflict === true ? null : requireRevision(data as TargetProfile);
}

type WrittenSet = { revision: TargetRevision; predecessor?: TargetRevision };

/**
 * Writes over `expectedId` only. With another target in force on that day, or the person's own (`isOwnTarget`), it writes
 * nothing and returns that one as `newer`. The write lands only while the row judged here is still in force, checked in
 * one transaction under the account's target lock. A target dated later, or one that cannot be read, does not hold it back.
 */
export async function writeTargetRevisionOver(
  client: SupabaseClient, userId: string, write: TargetRevisionWrite, expectedId: string | null, predecessor?: TargetRevisionWrite,
): Promise<(WrittenSet & { newer?: undefined }) | { revision?: undefined; newer: TargetRevision }> {
  // The database compares ids without regard to letter case.
  const expected = expectedId?.toLowerCase() ?? null;
  // Again only when another write landed between the read and the write.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const active = await activeProfile(client, userId, write.input.today), held = active && targetRevisionFromProfile(active);
    if (held && (active.id !== expected || isOwnTarget(held))) return { newer: held };
    // A row of the person's own that cannot be read cannot be sent back, so the write is refused.
    // `authored_by` marks an approval from before rows carried `target_source`.
    if (!held && (active?.target_source === "manual" || active?.target_source === "proposal" || active?.authored_by === "engine_proposal")) throw new HttpError(409, "own_target", "Your own target was kept. You can change it in Settings, under Body & targets.");
    const written = await writeTargetRevisionSet(client, userId, write, predecessor, { id: active?.id ?? null });
    if (written) return written;
  }
  throw new HttpError(503, "target_busy", "Your target changed while it was being saved. Try again.");
}

/**
 * Writes the new revision and optional Undo predecessor in one transaction, checking eligibility per date.
 * With `over`, writes only while `over.id` is the target in force (null: none yet) and returns null otherwise.
 */
export async function writeTargetRevisionSet(
  client: SupabaseClient, userId: string, current: TargetRevisionWrite, predecessor?: TargetRevisionWrite,
): Promise<WrittenSet>;
export async function writeTargetRevisionSet(
  client: SupabaseClient, userId: string, current: TargetRevisionWrite, predecessor: TargetRevisionWrite | undefined,
  over: { id: string | null },
): Promise<WrittenSet | null>;
export async function writeTargetRevisionSet(
  client: SupabaseClient, userId: string, current: TargetRevisionWrite, predecessor?: TargetRevisionWrite,
  over?: { id: string | null },
): Promise<WrittenSet | null> {
  const cache = new Map<string, ReturnType<typeof readTargetEligibility>>();
  const eligOn = (d: string) => cache.get(d) ?? cache.set(d, readTargetEligibility(client, userId, d)).get(d)!;
  const [curElig, prevElig] = await Promise.all([
    current.input.eligibility ?? eligOn(current.input.today),
    predecessor ? predecessor.input.eligibility ?? eligOn(predecessor.input.today) : null,
  ]);
  const withElig = (w: TargetRevisionWrite, eligibility = curElig) => ({ ...w.input, eligibility });
  if (!predecessor && !over) return { revision: await writeDerivedTargets(client, userId, withElig(current), current.requestId) };
  const [prior, next] = await Promise.all([
    predecessor ? deriveForWrite(client, userId, withElig(predecessor, prevElig ?? curElig)) : null,
    deriveForWrite(client, userId, withElig(current)),
  ]);
  const row = revisionPayload(next.revision, undefined, current.requestId, next.settings);
  const priorRow = prior ? revisionPayload(prior.revision, undefined, predecessor!.requestId, prior.settings) : undefined;
  const { data, error } = over
    ? await rpcWriteTargetRevisionOverChecked(userId, row, over.id, priorRow)
    : await rpcWriteTargetRevisionChecked(userId, row, priorRow);
  if (error) throw mapTargetWriteError(error);
  if ((data as { conflict?: unknown } | null)?.conflict === true) return null;
  if (!prior) return { revision: requireRevision(data as TargetProfile) };
  const rows = data as { predecessor?: TargetProfile; revision?: TargetProfile };
  const msg = "Target authority returned an incomplete revision set";
  return { predecessor: requireRevision(rows.predecessor, msg), revision: requireRevision(rows.revision, msg) };
}

export async function restoreTargetRevision(client: SupabaseClient, userId: string, revisionId: string, effectiveFrom: string): Promise<TargetRevision> {
  const { data, error } = await client.from("target_profiles").select("*").eq("user_id", userId).eq("id", revisionId).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "target_revision_not_found", "Target revision not found");
  const previous = targetRevisionFromProfile(data as TargetProfile);
  if (!previous) throw new HttpError(409, "legacy_target_revision", "Target revision cannot be restored");
  const eligibility = await readTargetEligibility(client, userId, effectiveFrom);
  if (eligibility.minor) throw new AdultOnlyError();
  if (!paceAllowed(eligibility) && Number(previous.inputs.goalRateBpWeek ?? 0) !== 0) {
    throw new HttpError(409, "rate_not_eligible", "That plan had a weight-change pace. Your current answers keep calories at maintenance.");
  }
  const restored = { ...previous, effectiveFrom, inputs: { ...previous.inputs, effectiveDate: effectiveFrom } };
  return requireRevision(await writeRevisionRow(userId, revisionPayload(restored, effectiveFrom)));
}

export async function floorsFor(client: SupabaseClient, userId: string): Promise<MacroFloors> {
  const profile = await activeProfile(client, userId);
  if (!profile) throw needProfile();
  return floorsOf(profile);
}

export async function activeTargets(client: SupabaseClient, userId: string, effectiveOn?: string): Promise<TargetsResponse | null> {
  const profile = await activeProfile(client, userId, effectiveOn);
  return profile ? targetsFromProfile(profile) : null;
}

/** Resolve one already-selected row without another database read (used by export routes). */
export function targetsFromProfile(profile: TargetProfile): TargetsResponse {
  const revision = targetRevisionFromProfile(profile);
  if (revision) return { id: profile.id, mode: profile.mode, raisedToFloor: false, resolved: { training: revision.training, rest: revision.rest }, revision };
  const grams = profile.mode === "percent"
    ? percentToGrams(profile.kcal_train, { proteinPct: Number(profile.protein_pct), fatPct: Number(profile.fat_pct), carbPct: Number(profile.carb_pct) })
    : { proteinG: Number(profile.protein_g), fatG: Number(profile.fat_g), carbG: Number(profile.carb_g) };
  const resolved = resolveProfileMacros({ kcalTrain: profile.kcal_train, kcalRest: profile.kcal_rest, ...grams }, floorsOf(profile));
  return {
    id: profile.id, mode: profile.mode, raisedToFloor: resolved.raisedToFloor,
    resolved: { training: resolved.training, rest: resolved.rest }, revision: null,
  };
}

const rateFitsGoal = (goal: unknown, rate: number) =>
  rate === 0 || (Number.isFinite(rate) && typeof goal === "string" && Object.hasOwn(RATE_PRESETS_BP, goal) && validateRate(goal as Goal, rate));
function authoredRate(requested: number | undefined, goal: unknown, eligibility: TargetEligibility, inherited: number | string | null | undefined): number {
  if (!paceAllowed(eligibility)) return 0;
  if (requested === undefined) return rateFitsGoal(goal, Number(inherited ?? 0)) ? Number(inherited ?? 0) : 0;
  if (!rateFitsGoal(goal, requested)) throw new HttpError(400, "rate_not_valid", "That pace is not one of the choices for your goal.");
  return requested;
}

export async function authorTargets(client: SupabaseClient, userId: string, req: TargetsRequest): Promise<TargetsResponse> {
  // Fall back to account day if req.effectiveFrom precedes the first revision (e.g. timezone travel).
  const active = await activeProfile(client, userId, req.effectiveFrom) ?? await activeProfile(client, userId);
  if (!active) throw needProfile();
  let authoredInput: Parameters<typeof authoredDays>[0];
  if (req.mode === "percent") {
    if (!req.percent) throw new HttpError(400, "bad_request", "percent body required");
    const check = validatePercentProfile(req.percent, req.kcalTrain, req.kcalRest, floorsOf(active));
    if (!check.ok) {
      throw new FloorViolationError(check.error,
        `At ${Math.min(req.kcalTrain, req.kcalRest)} kcal this split falls under a floor.`, check.minProteinPct, check.minFatPct);
    }
    authoredInput = { mode: "percent", kcalTrain: req.kcalTrain, kcalRest: req.kcalRest, percent: req.percent };
  } else {
    if (!req.grams) throw new HttpError(400, "bad_request", "grams body required");
    authoredInput = { mode: "grams", kcalTrain: req.kcalTrain, kcalRest: req.kcalRest, grams: req.grams };
  }
  const days = authoredDays(authoredInput);
  if (days.tooLow) throw invalidMacrosError(days.tooLow);
  const [settings, eligibility] = await Promise.all([
    client.from("user_settings").select("weight_kg, training_weekdays, activity_level, goal").eq("user_id", userId).maybeSingle(),
    readTargetEligibility(client, userId, req.effectiveFrom),
  ]);
  if (settings.error) throw settings.error;
  if (eligibility.minor) throw new AdultOnlyError();
  const weight = Number(settings.data?.weight_kg), hasWeight = Number.isFinite(weight) && weight > 0;
  return targetsFromProfile(await writeRevisionRow(userId, {
    effective_from: req.effectiveFrom, target_source: "manual", mode: req.mode,
    training_macros: days.training, rest_macros: days.rest,
    pin_training_kcal: req.kcalTrain, pin_rest_kcal: req.kcalRest, pin_protein_g: days.training.protein,
    input_weight_kg: hasWeight ? weight : null, input_weight_source: hasWeight ? "onboarding" : null,
    input_training_weekdays: settings.data?.training_weekdays ?? null, input_activity_level: settings.data?.activity_level ?? null,
    input_goal: settings.data?.goal ?? null, formula_name: "manual-macro-v1",
    protein_pct: req.percent?.proteinPct ?? null, fat_pct: req.percent?.fatPct ?? null, carb_pct: req.percent?.carbPct ?? null,
    goal_rate_bp_week: authoredRate(req.goalRateBpWeek, settings.data?.goal, eligibility, active.goal_rate_bp_week),
    ...seedColumns(targetSeedFromProfile(active)), max_weekly_kcal_step: req.maxWeeklyKcalStep ?? 150,
  }));
}
