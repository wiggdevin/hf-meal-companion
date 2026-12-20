"use client";
import { accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";
import type { CoachAction } from "@/lib/coach/actions";
import type { ApplyResult, UndoToken } from "@/lib/coach/apply-shared";
import { loadStore, saveStore } from "@/lib/store";
import { isProfileComplete, settingsWithBodyFatProvenance } from "@/lib/profile/energy";
import { targetSourceFor } from "@/lib/profile/derive";
import { settingsWithGoalRate } from "@/lib/profile/rate-goal";
import { announceSettingsChanged } from "@/lib/settings-events";
import { mutateUserSettings, USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import { settingsProfileToRow } from "@/lib/sync/user-settings";
import { persistDerivedTargetRevisionSet, restoreTargetRevisionOnline, settingsWithTargetRevision, type TargetPredecessor } from "@/lib/targets/client";
import { undoRestore } from "@/lib/targets/refusal";
import { targetDayFor } from "@/lib/targets/revision";
import { latestWeighInKg } from "@/lib/today/water-and-weight";
import type { Settings } from "@/lib/types";

type ProfileAction = Extract<CoachAction, { kind: "update_profile" }>;
type TargetsAction = Extract<CoachAction, { kind: "set_targets" }>;
type SettingsToken = Extract<UndoToken, { kind: "update_profile" | "set_targets" }>;
type TargetWriteContext = { now?: Date; tz?: string; fetchImpl?: typeof fetch };
const UNIT_FIELDS: readonly (keyof Settings)[] = ["weightUnit", "heightUnit"];
const MACRO_FIELDS = ["trainingKcal", "restKcal", "proteinG"] as const;
const effectiveDate = (ctx: TargetWriteContext) => targetDayFor(ctx.now ?? new Date());
const cachedWeighIn = (s: Settings) => (s.activeTargetProfile?.inputs?.weightSource === "weigh-in" ? s.activeTargetProfile.inputs.weightKg : null);
const deriveInput = (settings: Settings, today: string) => ({
  settings, latestWeighInKg: latestWeighInKg(today, settings) ?? cachedWeighIn(settings),
  today, trainingWeekdays: settings.trainingWeekdays ?? [], source: targetSourceFor(settings),
});
const writeSettings = (h: AccountHandle, next: Settings) => { assertCurrent(h); saveStore({ ...loadStore(), settings: next }); };

export async function syncProfileSettings(settings: Settings, h: AccountHandle = accountHandle(), fields: readonly (keyof Settings)[]): Promise<void> {
  await mutateUserSettings(h, (row) => {
    const rev = typeof row.rev === "number" ? row.rev : null;
    const { rev: _rev, user_id: _userId, ...stored } = row;
    void _rev; void _userId;
    const mapped: Record<string, unknown> = { ...settingsProfileToRow(settings), training_kcal: settings.trainingKcal, rest_kcal: settings.restKcal, protein_g: settings.proteinG };
    const patch = Object.fromEntries(fields.flatMap((f) => {
      const col = f.replace(/[A-Z]/g, (ch) => `_${ch.toLowerCase()}`);
      return Object.prototype.hasOwnProperty.call(mapped, col) ? [[col, mapped[col]]] : [];
    }));
    const payload = { ...stored, ...patch };
    return {
      row: { ...row, ...payload },
      op: { op_id: crypto.randomUUID(), entity: "user_settings" as const, entity_id: USER_SETTINGS_KEY, kind: rev === null ? ("create" as const) : ("update" as const), base_rev: rev, payload, client_ts: new Date().toISOString() },
      result: undefined,
    };
  });
}
async function persistTargets(h: AccountHandle, settings: Settings, ctx: TargetWriteContext, previous: Settings) {
  const today = effectiveDate(ctx);
  const result = await persistDerivedTargetRevisionSet(deriveInput(settings, today), { fetchImpl: ctx.fetchImpl, predecessor: targetPredecessorFor(previous, ctx, today), account: h });
  return { settings: settingsWithTargetRevision(settings, result.revision), undoPrevious: result.predecessor ? settingsWithTargetRevision(previous, result.predecessor) : previous };
}
export const targetPredecessorFor = (previous: Settings, ctx: TargetWriteContext, today: string = effectiveDate(ctx)): TargetPredecessor | undefined =>
  previous.activeTargetProfile?.id || !isProfileComplete(previous) ? undefined : { operation: "derive", input: deriveInput(previous, today) };
function restoreFields(current: Settings, previous: Settings, fields: (keyof Settings)[]): Settings {
  const next = structuredClone(current), mutable = next as unknown as Record<keyof Settings, unknown>, prior = previous as unknown as Record<keyof Settings, unknown>;
  for (const field of fields) { if (prior[field] === undefined) delete mutable[field]; else mutable[field] = structuredClone(prior[field]); }
  return next;
}

export async function applyUpdateProfile(action: ProfileAction, ctx: TargetWriteContext = {}): Promise<ApplyResult> {
  const h = accountHandle(), store = loadStore(), previous = structuredClone(store.settings);
  const { kind: _k, actionId: _a, flagged: _f, ...fields } = action;
  void _k; void _a; void _f;
  const touched = Object.keys(fields) as (keyof Settings)[], unitTouched = touched.filter((f) => UNIT_FIELDS.includes(f));
  if (unitTouched.length === touched.length) {
    const unitsNext: Settings = { ...store.settings, ...fields };
    await syncProfileSettings(unitsNext, h, touched); writeSettings(h, unitsNext); announceSettingsChanged();
    return { status: "applied", token: { kind: "update_profile", previous, fields: touched } };
  }
  let next: Settings = settingsWithGoalRate(store.settings, settingsWithBodyFatProvenance(store.settings, { ...store.settings, ...fields }));
  let undoPrevious = previous;
  if (isProfileComplete(next)) ({ settings: next, undoPrevious } = await persistTargets(h, next, ctx, previous));
  const extra: (keyof Settings)[] = [...(touched.includes("bodyFatPct") ? (["bodyFatSource", "bodyFatMeasuredOn"] as const) : []), ...(touched.includes("goal") ? (["goalRateBpWeek"] as const) : [])];
  await syncProfileSettings(next, h, [...touched, ...extra, ...(isProfileComplete(next) ? MACRO_FIELDS : [])]);
  writeSettings(h, next); if (unitTouched.length > 0) announceSettingsChanged();
  return { status: "applied", token: { kind: "update_profile", previous: undoPrevious, fields: [...new Set([...touched, ...extra, "activeTargetProfile" as const])] } };
}
export async function applySetTargets(action: TargetsAction, ctx: TargetWriteContext = {}): Promise<ApplyResult> {
  const h = accountHandle(), store = loadStore(), previous = structuredClone(store.settings);
  const setsTraining = action.kcal !== undefined && (action.dayType === "training" || action.dayType === "both");
  const setsRest = action.kcal !== undefined && (action.dayType === "rest" || action.dayType === "both");
  const next: Settings = {
    ...store.settings, ...(setsTraining ? { trainingKcal: action.kcal } : {}), ...(setsRest ? { restKcal: action.kcal } : {}),
    ...(action.proteinG !== undefined ? { proteinG: action.proteinG } : {}), changedAt: (ctx.now ?? new Date()).toISOString(),
  };
  if (!isProfileComplete(next)) return { status: "failed", reason: "Finish profile setup before changing targets." };
  const persisted = await persistTargets(h, next, ctx, previous);
  await syncProfileSettings(persisted.settings, h, MACRO_FIELDS); writeSettings(h, persisted.settings);
  const fields: (keyof Settings)[] = [
    "changedAt", "activeTargetProfile", ...(setsTraining ? (["trainingKcal"] as const) : []),
    ...(setsRest ? (["restKcal"] as const) : []), ...(action.proteinG !== undefined ? (["proteinG"] as const) : []),
  ];
  return { status: "applied", token: { kind: "set_targets", previous: persisted.undoPrevious, fields } };
}
export async function undoSettingsAction(token: SettingsToken, ctx: TargetWriteContext = {}): Promise<void> {
  const h = accountHandle();
  let next = restoreFields(loadStore().settings, token.previous, token.fields);
  const revisionId = token.fields.includes("activeTargetProfile") ? token.previous.activeTargetProfile?.id : undefined;
  if (revisionId) next = settingsWithTargetRevision(next, await undoRestore(() => restoreTargetRevisionOnline(revisionId, effectiveDate(ctx), ctx.fetchImpl, h)));
  await syncProfileSettings(next, h, [...token.fields, ...(revisionId ? MACRO_FIELDS : [])]);
  writeSettings(h, next);
  if (token.fields.some((f) => UNIT_FIELDS.includes(f))) announceSettingsChanged();
}
