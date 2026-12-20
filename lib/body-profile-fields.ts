"use client";
/** Draft, commit, and per-box retry state for body-profile fields. */
import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_BIRTH_YEAR, PROFILE_READ_ERROR, saveBodyProfile, subscribeBodyProfile, type BodyProfileColumns, type BodyProfileSubscription } from "@/lib/body-profile-client";
import { EMPTY_BODY_PROFILE, type BodyProfile, type Sex } from "@/lib/tdee";
export const SAVE_ERROR = "Couldn't save. Try again.", INVALID_NUMBER = "Enter a number.", INVALID_YEAR = "Enter a whole year.";
export type DraftKey = "heightCm" | "birthYear" | "bodyFatPct";
export type HeldKey = DraftKey | "sex";
export type Drafts = Record<DraftKey, string> & { sex: Sex | "" };
export const EMPTY_DRAFTS: Drafts = { heightCm: "", birthYear: "", bodyFatPct: "", sex: "" };
export type NumberField = { key: DraftKey; column: keyof BodyProfileColumns; label: string; unit: string; min: number; max: number; integer: boolean };
export const NUMBER_FIELDS = [
  { key: "heightCm", column: "height_cm", label: "Height", unit: "cm", min: 50, max: 260, integer: false },
  { key: "birthYear", column: "birth_year", label: "Birth year", unit: "", min: 1900, max: MAX_BIRTH_YEAR, integer: true },
  { key: "bodyFatPct", column: "body_fat_pct", label: "Body fat", unit: "%", min: 3, max: 70, integer: false },
] as const satisfies readonly NumberField[];
export type NumberDraft = { kind: "value"; value: number } | { kind: "clear" } | { kind: "invalid"; message: string };
export type CommitPlan = { kind: "save"; patch: Partial<BodyProfileColumns> } | { kind: "keep"; error: string } | { kind: "unchanged" };
export type SexChange = { drafts: Drafts; patch: Partial<BodyProfileColumns> | null };
export type BlurAction = { kind: "keep"; error: string } | { kind: "write"; patch: Partial<BodyProfileColumns> | null };
export type ProfileWrite = (patch: Partial<BodyProfileColumns>) => Promise<boolean>;
export type FailedSave = { key: HeldKey; patch: Partial<BodyProfileColumns> };
export type FieldCoordinator = {
  readonly held: ReadonlySet<HeldKey>; failed: () => FailedSave | null; hold: (key: HeldKey) => void;
  release: (key: HeldKey) => void; commitPatch: (key: HeldKey, patch: Partial<BodyProfileColumns>) => void; retry: () => boolean;
};
export type BodyProfileFieldsState = {
  drafts: Drafts; draftErrors: Partial<Record<DraftKey, string>>; error: string | null;
  onEdit: (key: DraftKey, raw: string) => void; onCommit: (key: DraftKey) => void;
  onSex: (raw: string) => void; onFocus: (key: DraftKey) => void; onRetry: () => void;
};
const text = (value: number | null) => (value === null ? "" : String(value));
export const draftsFromProfile = (profile: BodyProfile | null): Drafts => {
  const p = profile ?? EMPTY_BODY_PROFILE;
  return { heightCm: text(p.heightCm), birthYear: text(p.birthYear), bodyFatPct: text(p.bodyFatPct), sex: p.sex ?? "" };
};
export const draftWith = (drafts: Drafts, key: DraftKey, raw: string): Drafts => ({ ...drafts, [key]: raw });
export const blurOnEnter = (key: string, blur: () => void): void => { if (key === "Enter") blur(); };
/** Refresh only unheld boxes so sync pulls or saves never overwrite active typing. */
export const refreshDrafts = (current: Drafts, next: Drafts, held: ReadonlySet<HeldKey>): Drafts => ({
  heightCm: held.has("heightCm") ? current.heightCm : next.heightCm,
  birthYear: held.has("birthYear") ? current.birthYear : next.birthYear,
  bodyFatPct: held.has("bodyFatPct") ? current.bodyFatPct : next.bodyFatPct,
  sex: held.has("sex") ? current.sex : next.sex,
});
export function numberDraft(field: NumberField, raw: string): NumberDraft {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: "clear" };
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return { kind: "invalid", message: INVALID_NUMBER };
  if (field.integer && !Number.isInteger(value)) return { kind: "invalid", message: INVALID_YEAR };
  return value < field.min || value > field.max ? { kind: "invalid", message: `Enter a value from ${field.min} to ${field.max}.` } : { kind: "value", value };
}
export function commitPlan(field: NumberField, raw: string, stored: number | null): CommitPlan {
  const draft = numberDraft(field, raw);
  if (draft.kind === "invalid") return { kind: "keep", error: draft.message };
  if (draft.kind === "clear") return stored === null ? { kind: "unchanged" } : { kind: "save", patch: { [field.column]: null } };
  return draft.value === stored ? { kind: "unchanged" } : { kind: "save", patch: { [field.column]: draft.value } };
}
export const sexOrNull = (raw: string): Sex | null | undefined =>
  raw === "" ? null : raw === "female" || raw === "male" || raw === "unspecified" ? raw : undefined;
export function sexChange(drafts: Drafts, raw: string, stored: Sex | null): SexChange {
  const sex = sexOrNull(raw);
  return sex === undefined ? { drafts, patch: null } : { drafts: { ...drafts, sex: sex ?? "" }, patch: sex === stored ? null : { sex } };
}
export const blurAction = (field: NumberField, raw: string, stored: number | null): BlurAction => {
  const plan = commitPlan(field, raw, stored);
  return plan.kind === "keep" ? plan : { kind: "write", patch: plan.kind === "save" ? plan.patch : null };
};
export const clearedMessage = (errors: Partial<Record<DraftKey, string>>, key: DraftKey): Partial<Record<DraftKey, string>> => {
  const next = { ...errors }; delete next[key]; return next;
};
/** Per-box ordered attempt tracking and failure map; retry replays through `commitPatch`. */
export function createFieldCoordinator(write: ProfileWrite, onFailed: (failed: FailedSave | null) => void): FieldCoordinator {
  const held = new Set<HeldKey>(), attempts = new Map<HeldKey, number>(), failures = new Map<HeldKey, Partial<BodyProfileColumns>>();
  const current = (): FailedSave | null => { const last = [...failures].at(-1); return last ? { key: last[0], patch: last[1] } : null; };
  const notify = () => onFailed(current());
  const coordinator: FieldCoordinator = {
    held, failed: current, hold: (key) => { held.add(key); },
    release: (key) => { attempts.set(key, (attempts.get(key) ?? 0) + 1); held.delete(key); failures.delete(key); notify(); },
    commitPatch: (key, patch) => {
      const attempt = (attempts.get(key) ?? 0) + 1;
      attempts.set(key, attempt); held.delete(key); failures.delete(key); notify();
      void write(patch).then((saved) => {
        if (attempts.get(key) !== attempt) return;
        if (saved) { failures.delete(key); notify(); return; }
        held.add(key); failures.delete(key); failures.set(key, patch); notify();
      });
    },
    retry: () => { const next = current(); if (!next) return false; coordinator.commitPatch(next.key, next.patch); return true; },
  };
  return coordinator;
}
function useProfileRead(apply: (profile: BodyProfile) => void): { readError: boolean; retry: () => void } {
  const [readError, setReadError] = useState(false);
  const subscription = useRef<BodyProfileSubscription | null>(null), latest = useRef(apply);
  useEffect(() => { latest.current = apply; });
  useEffect(() => {
    const sub = subscribeBodyProfile((next) => { latest.current(next); setReadError(false); }, () => setReadError(true));
    subscription.current = sub; return sub.stop;
  }, []);
  return { readError, retry: () => subscription.current?.retry() };
}
export function useBodyProfileFields(): BodyProfileFieldsState {
  const [profile, setProfile] = useState<BodyProfile | null>(null);
  const [drafts, setDrafts] = useState<Drafts>(EMPTY_DRAFTS);
  const [draftErrors, setDraftErrors] = useState<Partial<Record<DraftKey, string>>>({});
  const [failed, setFailed] = useState<FailedSave | null>(null);
  const write = useCallback<ProfileWrite>(async (patch) => { try { await saveBodyProfile(patch); return true; } catch { return false; } }, []);
  const [coordinator] = useState(() => createFieldCoordinator(write, setFailed));
  const { readError, retry: retryRead } = useProfileRead((next) => {
    setProfile(next); setDrafts((prev) => refreshDrafts(prev, draftsFromProfile(next), coordinator.held));
  });
  return {
    drafts, draftErrors, error: failed ? SAVE_ERROR : readError ? PROFILE_READ_ERROR : null,
    onEdit: (key, raw) => { coordinator.hold(key); setDrafts((prev) => draftWith(prev, key, raw)); setDraftErrors((prev) => clearedMessage(prev, key)); },
    onCommit: (key) => {
      const field = NUMBER_FIELDS.find((f) => f.key === key);
      if (!field) return;
      const action = blurAction(field, drafts[key], (profile ?? EMPTY_BODY_PROFILE)[key]);
      if (action.kind === "keep") { setDraftErrors((prev) => ({ ...prev, [key]: action.error })); return; }
      setDraftErrors((prev) => clearedMessage(prev, key));
      if (action.patch === null) coordinator.release(key); else coordinator.commitPatch(key, action.patch);
    },
    onSex: (raw) => {
      const change = sexChange(drafts, raw, (profile ?? EMPTY_BODY_PROFILE).sex);
      setDrafts(change.drafts);
      if (change.patch === null) coordinator.release("sex"); else { coordinator.hold("sex"); coordinator.commitPatch("sex", change.patch); }
    },
    onFocus: (key) => coordinator.hold(key),
    onRetry: () => { if (!coordinator.retry()) retryRead(); },
  };
}
