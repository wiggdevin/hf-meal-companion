"use client";
/** Client persistence for onboarding completion, skip, settings mirror, and constraint patching. */
import { accountHandle, assertCurrent, currentAccountOrNull, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { readCachedDaily } from "@/lib/health-client";
import { bodyMassSource } from "@/lib/health/daily";
import { lbToKg } from "@/lib/health/units";
import { publishBodyProfile } from "@/lib/body-profile-client";
import { loadConstraints, saveConstraints } from "@/lib/constraints-client";
import { withRules, type RulesLeft } from "@/lib/profile/choice-rules";
import { applyFlagConstraints, CONSTRAINT_SAVE_WARNING, CONSTRAINTS_UNAVAILABLE, type ConstraintWrites } from "@/lib/profile/choice-rules-client";
import { localIsoDay, todayIso } from "@/lib/settings/date";
import { isProfileComplete } from "@/lib/profile/energy";
import { targetSourceFor } from "@/lib/profile/derive";
import { getDay, loadStore, saveStore } from "@/lib/store";
import { getRow } from "@/lib/sync/idb";
import { openFoodWorldAtOnboarding } from "@/lib/foods/world-open-client";
import { flushOutboxNow } from "@/lib/sync/client";
import { mutateUserSettings, USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import { settingsProfileFromRow, settingsProfileToRow, type ProfileDietPrefs, type ProfileSettings, type UserSettingsProfileRow } from "@/lib/sync/user-settings";
import { persistDerivedTargetRevision, settingsWithTargetRevision } from "@/lib/targets/client";
import { latestWeighInKg, saveMorningWeight } from "@/lib/today/water-and-weight";
import type { Settings, TargetRevision } from "@/lib/types";
import { eligibilityFromSafetyAnswers, RATE_HOLDS, safetyConditionEntries, type SafetyAnswers,
  type TargetEligibility } from "@/lib/profile/rate-eligibility";
import { buildCompletedSettings, buildSkippedSettings, changedPlanFields, createOnboardingState,
  normalizePreferenceFlags, onboardingReducer, type OnboardingState,
  PREFERENCE_FLAGS, type PlanField, type PreferenceFlag, parsedWeightKg, weightLbFor } from "./onboarding-state";

/** The rules setup shows, and any that reached this phone since it opened and were not switched off here. */
export function starterRules(state: Pick<OnboardingState, "flags" | "savedFlags" | "userOverrides">): PreferenceFlag[] {
  const late = normalizePreferenceFlags(loadStore().settings.dietPrefs?.flags)
    .filter((f) => !state.savedFlags?.includes(f) && state.userOverrides[f] !== false);
  return [...new Set([...state.flags, ...late])];
}
export type OnboardingSaveMode = "complete" | "skip";
export { CONSTRAINT_SAVE_WARNING, CONSTRAINTS_UNAVAILABLE };
export const ONBOARDING_SYNC_WARNING = "Your setup could not be saved to your account — check your connection and try again";
/** The profile in the phone's copy of the account row, or null when there is none or it cannot be read. */
async function mirroredProfile(): Promise<ProfileSettings | null> {
  const h = accountHandle();
  try {
    const row = await getRow(h, "user_settings", USER_SETTINGS_KEY) as UserSettingsProfileRow | undefined;
    return row ? settingsProfileFromRow(row) : null;
  } catch (e) {
    rethrowAccountChanged(e);
    return null;
  }
}
export async function loadOnboardingSettings(): Promise<Settings> {
  const local = loadStore().settings;
  return { ...local, ...await mirroredProfile() };
}
/** Fails closed (`null`) if the mirror cannot be read so accounts never leave onboarding unconfirmed. */
export const mirroredOnboardedAt = async (): Promise<string | null> => (await mirroredProfile())?.onboardedAt ?? null;

/** The weigh-in of the plan being saved, so the server gets the weight that the Plan step showed. */
const plannedWeighInKg: typeof latestWeighInKg = (date, settings) => {
  const plan = settings?.activeTargetProfile;
  if (!plan?.inputs || typeof plan.revision === "number") return latestWeighInKg(date);
  return plan.inputs.weightSource === "weigh-in" ? plan.inputs.weightKg : null;
};
type Diet = ProfileDietPrefs | null | undefined;
/**
 * The saved diet with only what the editor changed, so a rule or text that reached this phone while it was open stays.
 * A rule another phone took off meanwhile comes back, because the editor still shows it. With no saved row, `loaded` is all there is.
 */
export function dietAsEdited(loaded: Diet, edited: ProfileDietPrefs, saved: Diet): ProfileDietPrefs {
  const held = saved === undefined ? loaded : saved, name = (f: string): string => normalizePreferenceFlags([f])[0] ?? f;
  const now = edited.flags.map(name), off: string[] = normalizePreferenceFlags(loaded?.flags).filter((f) => !now.includes(f));
  // A stored value that is not text would make the settings sync read the whole list as empty.
  const kept = (Array.isArray(held?.flags) ? held.flags : []).filter((f) => typeof f === "string").map(name).filter((f) => !off.includes(f));
  const next: ProfileDietPrefs = { ...held, flags: [...new Set([...kept, ...now])] };
  if ((edited.text ?? "").trim() !== (loaded?.text ?? "").trim()) next.text = edited.text;
  for (const key of ["lifestyle", "water", "taste"] as const) {
    if (JSON.stringify(edited[key]) === JSON.stringify(loaded?.[key])) continue;
    delete next[key];
    if (edited[key]) Object.assign(next, { [key]: edited[key] });
  }
  return next;
}
/**
 * The phone's copy of the settings takes the diet that was really saved, not the one the editor started from.
 * With no readable saved row, the rules already on the phone stay.
 */
async function withSavedDiet(settings: Settings, loaded: Diet): Promise<Settings> {
  const saved = (await mirroredProfile())?.dietPrefs;
  if (saved) return { ...settings, dietPrefs: saved };
  const held = loadStore().settings.dietPrefs;
  return held ? { ...settings, dietPrefs: settings.dietPrefs ? dietAsEdited(loaded, settings.dietPrefs, held) : held } : settings;
}

export async function saveOnboardingSettings(
  settings: Settings, mode: OnboardingSaveMode = "complete", pinFields: readonly PlanField[] = [],
  writeTargets: typeof persistDerivedTargetRevision = persistDerivedTargetRevision,
  readLatestWeighIn: typeof latestWeighInKg = plannedWeighInKg,
  targetRequestId?: string, omitOnboardedAt = false, loadedDiet?: Diet,
): Promise<TargetRevision | undefined> {
  const h = accountHandle();
  const targetDate = settings.onboardedAt ? localIsoDay(settings.onboardedAt) : undefined;
  const write = (input: Parameters<typeof writeTargets>[0]) =>
    targetRequestId === undefined ? writeTargets(input) : writeTargets(input, undefined, undefined, targetRequestId);
  const revision = mode === "complete" && targetDate && isProfileComplete(settings)
    ? await write({
      settings, latestWeighInKg: readLatestWeighIn(targetDate, settings),
      today: targetDate, trainingWeekdays: settings.trainingWeekdays ?? [], source: targetSourceFor(settings),
    }) : undefined;
  await mutateUserSettings(h, (row) => {
    const rev = typeof row.rev === "number" ? row.rev : null;
    const { rev: _rev, user_id: _userId, ...stored } = row;
    void _rev; void _userId;
    const edited = settingsProfileToRow(settings);
    if (edited.diet_prefs) edited.diet_prefs = dietAsEdited(loadedDiet, edited.diet_prefs, row.diet_prefs as Diet);
    const { onboarded_at: _stamp, ...withoutStamp } = edited;
    void _stamp;
    const profile = mode === "skip"
      ? { onboarded_at: settings.onboardedAt ?? null }
      : {
        ...(omitOnboardedAt ? withoutStamp : edited),
        ...(pinFields.includes("trainingKcal") ? { training_kcal: settings.trainingKcal } : {}),
        ...(pinFields.includes("restKcal") ? { rest_kcal: settings.restKcal } : {}),
        ...(pinFields.includes("proteinG") ? { protein_g: settings.proteinG } : {}),
      };
    const payload = { ...stored, ...profile };
    return {
      row: { ...row, ...payload },
      op: {
        op_id: crypto.randomUUID(), entity: "user_settings" as const, entity_id: USER_SETTINGS_KEY,
        kind: rev === null ? "create" as const : "update" as const, base_rev: rev, payload, client_ts: new Date().toISOString(),
      },
      result: undefined,
    };
  });
  publishBodyProfile();
  return revision;
}
export type OnboardingPersistence = ConstraintWrites & {
  saveLocal: (settings: Settings) => void;
  saveSynced: (
    settings: Settings, mode: OnboardingSaveMode, pinFields?: readonly PlanField[],
    targetRequestId?: string, omitOnboardedAt?: boolean, loadedDiet?: Diet,
  ) => Promise<TargetRevision | undefined | void>;
  saveWeighIn: (localDate: string, lb: number) => Promise<string | null>;
  localDate: () => string;
  hasWeighIn: (localDate: string) => boolean;
  openFoodWorld: (h: AccountHandle) => Promise<void>;
  /** Without it, a rule never leaves the lists by itself. */
  savedAsOff?: (off: readonly string[]) => Promise<boolean>;
};

export async function openFoodWorld(h: AccountHandle): Promise<void> {
  await openFoodWorldAtOnboarding(h);
}
/** `saveSynced` only puts the choice in line on this phone. The server can still refuse it, and another phone's answer can win. */
export async function savedAsOff(off: readonly string[]): Promise<boolean> {
  if (!await flushOutboxNow(accountHandle())) return false;
  const saved = await mirroredProfile();
  return saved !== null && !normalizePreferenceFlags(saved.dietPrefs?.flags).some((f) => off.includes(f));
}
const persistence: OnboardingPersistence = {
  saveLocal: (settings) => saveStore({ ...loadStore(), settings }),
  saveSynced: (settings, mode, pinFields, targetRequestId, omitOnboardedAt, loadedDiet) =>
    saveOnboardingSettings(settings, mode, pinFields, undefined, undefined, targetRequestId, omitOnboardedAt, loadedDiet),
  saveWeighIn: (date, lb) => saveMorningWeight(date, lb, () => {}, { skipTargets: true }),
  loadConstraints: () => loadConstraints(), saveConstraints: (patch, rev) => saveConstraints(patch, rev),
  localDate: todayIso, hasWeighIn: (localDate) => typeof getDay(localDate)?.weightLb === "number", openFoodWorld, savedAsOff,
};
/** With `off`, the choices whose first try did not land: their rules stay, and `onLeft` hears which ones still block. */
export async function retryOnboardingConstraints(
  flags: readonly PreferenceFlag[], off: readonly string[] = [], onLeft: (left?: RulesLeft) => void = () => {},
): Promise<boolean> {
  const done = await applyFlagConstraints(accountHandle(), flags, persistence, { off, ask: true });
  if (done.constraintsSaved) onLeft(done.left);
  return done.constraintsSaved;
}
export const sameWeightKg = (a: number | null | undefined, b: number | null | undefined): boolean =>
  a == null || b == null ? a == b : Math.round(a * 1000) === Math.round(b * 1000);
/** A new weight, or the first one, is logged as today's weigh-in by the save. */
const logsTypedWeight = (base: Settings, state: OnboardingState, hasWeighIn: boolean) => weightLbFor(state) !== null
  && (!sameWeightKg(parsedWeightKg(state), base.weightKg) || (!base.onboardedAt && !hasWeighIn));
/** The weigh-in the saved plan will use. A weight typed now counts as today's; only a scale's reading from today outranks it. */
export function planWeighInKg(
  base: Settings, state: OnboardingState, today = todayIso(), hasWeighIn = persistence.hasWeighIn(today),
): number | null {
  const typed = weightLbFor(state);
  if (typed === null || !logsTypedWeight(base, state, hasWeighIn)) return latestWeighInKg(today, base);
  const day = readCachedDaily(currentAccountOrNull())?.response.days.find((d) => d.local_date === today);
  return typeof day?.body_mass_kg === "number" && bodyMassSource(day) !== "manual" ? day.body_mass_kg : lbToKg(typed);
}
export type CompletedOnboardingResult = {
  settings: Settings; constraintsSaved: boolean; error?: string;
  profileWritten?: false; stamp?: () => Promise<void>;
  /** Rules that still block after their choice was turned off here, or the choices to try again when that did not save. */
  left?: RulesLeft; choicesOff?: string[];
  /** What the editor showed when it saved. A rule that arrived meanwhile is in `settings` only. */
  shownDiet?: ProfileDietPrefs | null;
};
/**
 * `loadedDiet` is the diet the editor started from, when `base` already holds edits.
 * `opened` is all the settings an editor of a finished profile started from.
 */
export type CompletedOnboardingOptions = { deferStamp?: boolean; loadedDiet?: ProfileDietPrefs | null; opened?: Settings };

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const SAVED_TOGETHER = [["heightUnit"], ["activityLevel"], ["trainingWeekdays"], ["goal", "goalRateBpWeek"], ["mealsPerDay"]] as const;
/** What the editor did not change is taken from the saved row, so another phone's change stays and the target follows it. */
function onSavedProfile(base: Settings, state: OnboardingState, opened: Settings, saved: ProfileSettings) {
  const was = createOnboardingState(opened), now = createOnboardingState({ ...opened, ...saved, dietPrefs: opened.dietPrefs });
  const next: OnboardingState = { ...state, body: { ...state.body } };
  for (const key of ["heightCm", "birthYear", "sex"] as const) {
    if (state.body[key] === was.body[key]) Object.assign(next.body, { [key]: now.body[key] });
  }
  for (const keys of SAVED_TOGETHER) {
    if (keys.every((k) => same(state[k], was[k]))) for (const k of keys) Object.assign(next, { [k]: now[k] });
  }
  if (state.body.bodyFatPct === was.body.bodyFatPct && state.bodyFatSource === was.bodyFatSource
    && state.bodyFatMeasuredOn === was.bodyFatMeasuredOn) {
    next.body.bodyFatPct = now.body.bodyFatPct;
    next.bodyFatSource = now.bodyFatSource; next.bodyFatMeasuredOn = now.bodyFatMeasuredOn;
  }
  if (sameWeightKg(parsedWeightKg(state), parsedWeightKg(was))) {
    const { weight, weightUnit, weightSeed } = onboardingReducer(now,
      { type: "set_weight_unit", value: state.weightUnit === was.weightUnit ? now.weightUnit : state.weightUnit });
    Object.assign(next, { weight, weightUnit, weightSeed });
  }
  const merged: Settings = { ...base, ...saved, dietPrefs: base.dietPrefs };
  for (const key of ["cuisines", "countryCode"] as const) {
    if (!same(base[key], opened[key])) Object.assign(merged, { [key]: base[key] });
  }
  return { base: merged, state: next };
}

export async function persistCompletedOnboarding(
  base: Settings, state: OnboardingState, now = new Date(), deps: OnboardingPersistence = persistence,
  safety: SafetyAnswers = {}, targetRequestId?: string,
  storedEligibility?: TargetEligibility | null, options: CompletedOnboardingOptions = {},
): Promise<CompletedOnboardingResult> {
  const h = accountHandle();
  const saved = options.opened && await mirroredProfile();
  // A row that lacks an answer the editor opened with, such as a bare skip stamp, is not used: what the editor shows is saved.
  const lacks = saved && Object.entries(saved).some(([k, v]) => k !== "dietPrefs" && v == null && options.opened?.[k as keyof Settings] != null);
  if (options.opened && saved && !lacks) ({ base, state } = onSavedProfile(base, state, options.opened, saved));
  const deferStamp = options.deferStamp === true;
  const conditions = safetyConditionEntries(safety);
  const round = eligibilityFromSafetyAnswers(safety);
  const eligibility: TargetEligibility = storedEligibility ? {
    holds: RATE_HOLDS.filter((hold) => round.holds.includes(hold) || storedEligibility.holds.includes(hold)),
    minor: round.minor || storedEligibility.minor,
  } : round;
  const localDate = deps.localDate(), hasWeighIn = deps.hasWeighIn(localDate);
  const settings = buildCompletedSettings(base, state, now, eligibility, planWeighInKg(base, state, localDate, hasWeighIn));
  // Write safety-round conditions before target derivation so the server enforces the hold immediately.
  if (conditions.length > 0) {
    const first = await applyFlagConstraints(h, state.flags, deps, { conditions });
    if (!first.constraintsSaved) return { settings: base, ...first, profileWritten: false };
  }
  const weightLb = weightLbFor(state);
  if (weightLb !== null && logsTypedWeight(base, state, hasWeighIn)) await deps.saveWeighIn(localDate, weightLb);
  assertCurrent(h);
  const changed = changedPlanFields(base, settings);
  const loaded = options.loadedDiet === undefined ? base.dietPrefs : options.loadedDiet;
  // A rule switched on and off again here was shown too, so switching it off takes it off.
  const tappedOff = PREFERENCE_FLAGS.filter((f) => state.userOverrides[f] === false);
  const loadedDiet = tappedOff.length ? { text: "", ...loaded, flags: [...(loaded?.flags ?? []), ...tappedOff] } : loaded;
  const syncArgs: Parameters<OnboardingPersistence["saveSynced"]> = deferStamp || loadedDiet
    ? [settings, "complete", changed, targetRequestId, deferStamp, loadedDiet]
    : targetRequestId !== undefined ? [settings, "complete", changed, targetRequestId] : [settings, "complete", changed];
  const off = withRules(normalizePreferenceFlags(loadedDiet?.flags).filter((f) => !state.flags.includes(f)));
  // Setup in the chat can also drop a choice because it read the words another way. Only a tap takes a rule off the lists.
  const tapped = off.every((f) => tappedOff.some((t) => t === f));
  const seen = off.length > 0 ? await deps.loadConstraints() : null;
  assertCurrent(h);
  const saving = deps.saveSynced(...syncArgs);
  // A rule leaves the lists only after the account itself has the choice as off.
  const [revision, constraints] = off.length > 0
    ? [await saving, await applyFlagConstraints(h, state.flags, { ...deps, loadConstraints: async () => seen }, { off, ask: !tapped || !await deps.savedAsOff?.(off) })]
    : await Promise.all([saving, conditions.length > 0 ? Promise.resolve({ constraintsSaved: true } as const) : applyFlagConstraints(h, state.flags, deps)]);
  const savedSettings = await withSavedDiet(revision ? settingsWithTargetRevision(settings, revision) : settings, loadedDiet);
  assertCurrent(h);
  if (deferStamp) {
    deps.saveLocal({ ...savedSettings, onboardedAt: base.onboardedAt ?? null });
    let stamped: Promise<void> | null = null;
    const stamp = () => {
      stamped ??= (async () => {
        const latest = await withSavedDiet(savedSettings, loadedDiet);
        assertCurrent(h);
        deps.saveLocal(latest);
        await deps.saveSynced(savedSettings, "skip");
        assertCurrent(h);
        if (!base.onboardedAt && conditions.length === 0) await deps.openFoodWorld(h);
      })().catch((error) => { stamped = null; throw error; });
      return stamped;
    };
    return { settings: savedSettings, ...constraints, stamp, shownDiet: settings.dietPrefs };
  }
  deps.saveLocal(savedSettings);
  if (!base.onboardedAt && conditions.length === 0) await deps.openFoodWorld(h);
  return { settings: savedSettings, ...constraints };
}
/** Always creates the empty `constraint_profiles` row before stamping `onboarded_at`. */
export async function persistSkippedOnboarding(
  base: Settings, now = new Date(),
  deps: Pick<OnboardingPersistence, "saveLocal" | "saveSynced" | "loadConstraints" | "saveConstraints" | "openFoodWorld"> = persistence,
): Promise<Settings> {
  const h = accountHandle();
  const constraints = await applyFlagConstraints(h, [], deps);
  if (!constraints.constraintsSaved) throw new Error(CONSTRAINTS_UNAVAILABLE);
  const settings = await withSavedDiet(buildSkippedSettings(base, now), base.dietPrefs);
  assertCurrent(h);
  deps.saveLocal(settings);
  await deps.saveSynced(settings, "skip");
  if (!base.onboardedAt) await deps.openFoodWorld(h);
  return settings;
}
