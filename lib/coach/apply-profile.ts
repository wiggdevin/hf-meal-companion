"use client";
import { accountHandle, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { replayId } from "@/lib/coach/replay";
import type { CoachAction } from "@/lib/coach/actions";
import type { ApplyResult, UndoOutcome, UndoToken } from "@/lib/coach/apply-shared";
import { NOT_HERE_YET_REASON } from "@/lib/coach/undo-types";
import { loadStore, saveStore } from "@/lib/store";
import { isProfileComplete, settingsWithBodyFatProvenance } from "@/lib/profile/energy";
import { isOwnTarget, targetSourceFor } from "@/lib/profile/derive";
import { settingsWithGoalRate } from "@/lib/profile/rate-goal";
import { announceSettingsChanged } from "@/lib/settings-events";
import { getRow } from "@/lib/sync/idb";
import { mutateUserSettings, USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import { settingsProfileFromRow, settingsProfileToRow, type UserSettingsProfileRow } from "@/lib/sync/user-settings";
import { persistDerivedTargetRevisionSet, restoreTargetRevisionOnline, settingsWithTargetRevision, type TargetPredecessor } from "@/lib/targets/client";
import { undoRestore } from "@/lib/targets/refusal";
import { targetDayFor } from "@/lib/targets/revision";
import { latestWeighInKg } from "@/lib/today/water-and-weight";
import type { Settings, TargetRevision } from "@/lib/types";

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
/** What one write changes. It is applied to the settings of that moment, so an edit made during the request stays. */
type SettingsPatch = (current: Settings) => Settings;
const patched = (h: AccountHandle, patch: SettingsPatch): Settings => { assertCurrent(h); return patch(loadStore().settings); };
const writeSettings = (h: AccountHandle, patch: SettingsPatch) => { const settings = patched(h, patch); saveStore({ ...loadStore(), settings }); };
/** What the person chose for their targets. The weight is left out, because a weigh-in changes it. */
const CHOICES = ["sex", "birthYear", "heightCm", "bodyFatPct", "bodyFatSource", "bodyFatMeasuredOn", "activityLevel", "goal", "goalRateBpWeek",
  "trainingWeekdays", ...MACRO_FIELDS] as const satisfies readonly (keyof Settings)[];
const settingsState = (fields: readonly (keyof Settings)[], s: Partial<Settings> = loadStore().settings): string[] =>
  fields.filter((f) => f !== "changedAt").map((f) => (f === "activeTargetProfile" ? targetBasis(s) : JSON.stringify(s[f] ?? null)));
export const targetChoices = (): string => JSON.stringify(settingsState(CHOICES));
/**
 * What the targets rest on, the weight last. Their numbers count when the person chose them, in a proposal or a macro split: else the
 * server recomputes them by itself, as on a birthday. The id and the dates are left out, because each restore writes the same targets under new ones.
 */
export function targetBasis({ activeTargetProfile: active }: Partial<Settings> = loadStore().settings): string {
  const i = active?.inputs, chosen = active?.source === "proposal" || i?.formulaName === "manual-macro-v1", numbers = active && chosen ? [active.training, active.rest].flatMap((m) => [m.kcal, m.protein, m.carbs, m.fat]) : null;
  return JSON.stringify([numbers, i?.activity, i?.goal, i?.trainingWeekdays.slice().sort(), i?.weightKg.toFixed(3)].map((v) => v ?? null));
}
/**
 * What a card with these fields left behind. With target fields it also keeps the choices that the targets were made from.
 * Of the settings before it, only what Undo reads: with all targets of the past, the server refused the record as too large.
 */
const leftBy = (previous: Settings, fields: (keyof Settings)[]) => ({
  previous: Object.fromEntries([...new Set<keyof Settings>([...fields, ...CHOICES, "activeTargetProfile"])].map((f) => [f, previous[f]])) as Partial<Settings>,
  fields, written: settingsState([...fields, ...CHOICES]), made: loadStore().settings.activeTargetProfile?.id,
});
/**
 * JG-024: a later change by the person stays. A field may hold what the card wrote, or what a first try at this Undo put back.
 * Newer targets can also come from a choice that the card did not touch, such as another height.
 */
function changedSince({ written, previous, fields, made }: SettingsToken): boolean {
  const active = loadStore().settings.activeTargetProfile?.id, checked = fields.includes("activeTargetProfile") && active !== made ? [...fields, ...CHOICES] : fields;
  const before = settingsState(checked, previous);
  return written !== undefined && settingsState(checked).some((now, i) => now !== written[i] && now !== before[i]);
}
/**
 * On another phone. The targets come from the server at once, and the choices with the next sync of the phone that made the change. With only
 * the targets there, that phone still has something to send, and it would come after the Undo. The pins of a target show it in the row alone.
 * When all is as before while the card's own target (`made`) did come, an Undo stopped halfway or the card changed nothing. Pins alone are not waited for then.
 */
async function reachedHere(h: AccountHandle, { written = [], previous, fields, made }: SettingsToken): Promise<"all" | "part" | "nothing"> {
  const names = fields.filter((f) => f !== "changedAt"), target = names.indexOf("activeTargetProfile"), now = settingsState(fields), before = settingsState(fields, previous);
  const its = before.flatMap((v, i) => (i !== target && v !== written[i] ? [i] : []));
  if (now.every((v, i) => v === before[i])) return made && its.every((i) => MACRO_FIELDS.some((f) => f === names[i])) && await getRow(h, "target_profiles", made) ? "all" : "nothing";
  const row = (await getRow(h, "user_settings", USER_SETTINGS_KEY) ?? {}) as UserSettingsProfileRow & Record<"training_kcal" | "rest_kcal" | "protein_g", number | null>;
  const sent = settingsState(fields, { ...settingsProfileFromRow(row), trainingKcal: row.training_kcal, restKcal: row.rest_kcal, proteinG: row.protein_g } as Partial<Settings>);
  return its.length > 0 && its.every((i) => sent[i] === before[i]) && now[target] === written[target] ? "part" : "all";
}
const patchOf = (next: Settings, fields: readonly (keyof Settings)[], revision?: TargetRevision): SettingsPatch => (current) => {
  const merged: Settings = { ...current, ...Object.fromEntries(fields.map((f) => [f, next[f]])) };
  return revision ? settingsWithTargetRevision(merged, revision) : merged;
};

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
async function persistTargets(h: AccountHandle, settings: Settings, ctx: TargetWriteContext, previous: Settings, requestIds?: [string, string]) {
  const today = effectiveDate(ctx);
  const result = await persistDerivedTargetRevisionSet(deriveInput(settings, today), { fetchImpl: ctx.fetchImpl, predecessor: targetPredecessorFor(previous, ctx, today), account: h, requestIds });
  return { revision: result.revision, undoPrevious: result.predecessor ? settingsWithTargetRevision(previous, result.predecessor) : previous };
}
export const targetPredecessorFor = (previous: Settings, ctx: TargetWriteContext, today: string = effectiveDate(ctx)): TargetPredecessor | undefined =>
  previous.activeTargetProfile?.id || !isProfileComplete(previous) ? undefined : { operation: "derive", input: deriveInput(previous, today) };
function restoreFields(current: Settings, previous: Partial<Settings>, fields: (keyof Settings)[]): Settings {
  const next = structuredClone(current), mutable = next as unknown as Record<keyof Settings, unknown>, prior = previous as unknown as Record<keyof Settings, unknown>;
  for (const field of fields) { if (prior[field] === undefined) delete mutable[field]; else mutable[field] = structuredClone(prior[field]); }
  return next;
}

/** Try again on a coach card asks for the same revision. Settings has no card of its own, so each save is new. */
const cardRequestIds = async (h: AccountHandle, action: ProfileAction | TargetsAction): Promise<[string, string] | undefined> =>
  action.actionId === "settings" ? undefined : [await replayId(h, action, "target"), await replayId(h, action, "prior")];

export async function applyUpdateProfile(action: ProfileAction, ctx: TargetWriteContext = {}): Promise<ApplyResult> {
  const h = accountHandle(), store = loadStore(), previous = structuredClone(store.settings);
  const { kind: _k, actionId: _a, flagged: _f, ...fields } = action;
  void _k; void _a; void _f;
  const touched = Object.keys(fields) as (keyof Settings)[], unitTouched = touched.filter((f) => UNIT_FIELDS.includes(f));
  if (unitTouched.length === touched.length) {
    const units: SettingsPatch = (current) => ({ ...current, ...fields });
    await syncProfileSettings(patched(h, units), h, touched); writeSettings(h, units); announceSettingsChanged();
    return { status: "applied", token: { kind: "update_profile", ...leftBy(previous, touched) } };
  }
  const withCard = (current: Settings): Settings => settingsWithGoalRate(current, settingsWithBodyFatProvenance(current, { ...current, ...fields }));
  const next = withCard(store.settings);
  const requestIds = await cardRequestIds(h, action);
  const persisted = isProfileComplete(next) ? await persistTargets(h, next, ctx, previous, requestIds) : null;
  const extra: (keyof Settings)[] = [...(touched.includes("bodyFatPct") ? (["bodyFatSource", "bodyFatMeasuredOn"] as const) : []), ...(touched.includes("goal") ? (["goalRateBpWeek"] as const) : [])];
  // The fields that follow from the card's are worked out again from the settings of now, which may have changed meanwhile.
  const patch: SettingsPatch = (current) => patchOf(withCard(current), [...touched, ...extra], persisted?.revision)(current);
  await syncProfileSettings(patched(h, patch), h, [...touched, ...extra, ...(persisted ? MACRO_FIELDS : [])]);
  // A following field that changed during the request is that later choice, so Undo of this card leaves it.
  const own = extra.filter((f) => JSON.stringify(loadStore().settings[f]) === JSON.stringify(previous[f]) || touched.includes(f));
  writeSettings(h, patch); if (unitTouched.length > 0) announceSettingsChanged();
  const all = [...new Set([...touched, ...own, "activeTargetProfile" as const])];
  return { status: "applied", token: { kind: "update_profile", ...leftBy(persisted?.undoPrevious ?? previous, all) } };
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
  const persisted = await persistTargets(h, next, ctx, previous, await cardRequestIds(h, action));
  const pinned: (keyof Settings)[] = [
    ...(setsTraining ? (["trainingKcal"] as const) : []), ...(setsRest ? (["restKcal"] as const) : []),
    ...(action.proteinG !== undefined ? (["proteinG"] as const) : []),
  ];
  const patch = patchOf(next, ["changedAt", ...pinned], persisted.revision);
  await syncProfileSettings(patched(h, patch), h, MACRO_FIELDS); writeSettings(h, patch);
  const all: (keyof Settings)[] = ["changedAt", "activeTargetProfile", ...pinned];
  return { status: "applied", token: { kind: "set_targets", ...leftBy(persisted.undoPrevious, all) } };
}
/** `elsewhere`: another phone made the change. */
export async function undoSettingsAction(token: SettingsToken, ctx: TargetWriteContext & { elsewhere?: true } = {}): Promise<UndoOutcome> {
  const h = accountHandle();
  // Another phone may have set other targets since. For a card of another phone the newest data was read already.
  if (!ctx.elsewhere && token.fields.includes("activeTargetProfile")) await import("@/lib/sync/client").then((s) => s.syncOnce(h)).catch(rethrowAccountChanged);
  const here = ctx.elsewhere ? await reachedHere(h, token) : "all";
  assertCurrent(h);
  if (here === "nothing") return { already: true };
  if (changedSince(token)) {
    throw new Error(`Your ${token.kind === "set_targets" ? "targets have" : "profile or targets have"} changed since, so Undo left them alone.`);
  }
  if (here === "part") throw new Error(NOT_HERE_YET_REASON);
  const revisionId = token.fields.includes("activeTargetProfile") ? token.previous.activeTargetProfile?.id : undefined;
  // The phone that made the change can be a day ahead of this one. Its targets are from its own day, and there they must be replaced.
  const today = effectiveDate(ctx), its = loadStore().settings.targetHistory?.find((r) => r.id === token.made)?.effectiveFrom, from = its && its > today ? its : today;
  const revision = revisionId ? await undoRestore(() => restoreTargetRevisionOnline(revisionId, from, ctx.fetchImpl, h)) : null;
  const patch: SettingsPatch = (current) => {
    const restored = restoreFields(current, token.previous, token.fields);
    return revision ? settingsWithTargetRevision(restored, revision) : restored;
  };
  await syncProfileSettings(patched(h, patch), h, [...token.fields, ...(revision ? MACRO_FIELDS : [])]);
  writeSettings(h, patch);
  if (token.fields.some((f) => UNIT_FIELDS.includes(f))) announceSettingsChanged();
  if (revision?.id && !isOwnTarget(revision)) await followLaterWeight(h, revision.id, from, ctx.fetchImpl).catch(rethrowAccountChanged);
}
/** A weight that was logged after an own target left that target as it was. The targets from before it need that weight now. */
async function followLaterWeight(h: AccountHandle, id: string, today: string, fetchImpl?: typeof fetch): Promise<void> {
  const [{ followWeightsLeft }, { readServerDays, weighInsOf }] = await Promise.all([import("@/lib/coach/apply-body"), import("@/lib/coach/undone-weights")]);
  const days = await readServerDays(h, today, fetchImpl);
  if (days) await followWeightsLeft(h, id, weighInsOf(days), today, { back: true, fetchImpl });
}
