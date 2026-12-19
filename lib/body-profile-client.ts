"use client";
/** Client boundary for body-profile columns on the normalized `user_settings` row. */
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { accountHandle } from "@/lib/device/account";
import { EMPTY_BODY_PROFILE, PROFILE_UNAVAILABLE, profileState, type BodyProfile, type ProfileState, type Sex } from "@/lib/tdee";
import { getRow } from "@/lib/sync/idb";
import type { BodyFatSource } from "@/lib/types";
import { mutateUserSettings, USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import { SYNCED_EVENT } from "@/lib/sync/client";
export const BODY_PROFILE_CHANGED_EVENT = "meal-companion:body-profile-changed";
export const PROFILE_READ_ERROR = "Couldn't read your profile.";
export const MAX_BIRTH_YEAR = new Date().getFullYear();
export type BodyProfileColumns = {
  height_cm: number | null; birth_year: number | null; sex: Sex | null; body_fat_pct: number | null;
  body_fat_source?: BodyFatSource | null; body_fat_measured_on?: string | null;
};
export type BodyProfileSubscription = { stop: () => void; retry: () => void };
export type BodyProfileRead = {
  profile: BodyProfile | null; state: ProfileState;
  status: "loading" | "ready" | "error"; error: unknown; retry: () => void;
};
type Row = Record<string, unknown> & { rev?: number };
const bus: EventTarget | null = typeof EventTarget === "function" ? new EventTarget() : null;
const pageTarget = (): EventTarget | null =>
  typeof window !== "undefined" ? (window as unknown as EventTarget)
    : typeof (globalThis as { dispatchEvent?: unknown }).dispatchEvent === "function"
      ? (globalThis as unknown as EventTarget) : null;
const ProfileRowSchema = z.object({
  height_cm: z.number().min(50).max(260).nullable().optional(),
  birth_year: z.number().int().min(1900).max(MAX_BIRTH_YEAR).nullable().optional(),
  sex: z.enum(["female", "male", "unspecified"]).nullable().optional(),
  body_fat_pct: z.number().min(3).max(70).nullable().optional(),
});
export function profileFromRow(row: Row | undefined | null): BodyProfile {
  if (!row) return { ...EMPTY_BODY_PROFILE };
  const parsed = ProfileRowSchema.safeParse(row);
  if (!parsed.success) {
    throw new Error(`${PROFILE_READ_ERROR} The stored row is not a profile (${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}).`);
  }
  const { height_cm, birth_year, sex, body_fat_pct } = parsed.data;
  return { heightCm: height_cm ?? null, birthYear: birth_year ?? null, sex: sex ?? null, bodyFatPct: body_fat_pct ?? null };
}
export async function loadBodyProfile(): Promise<BodyProfile> {
  return profileFromRow((await getRow(accountHandle(), "user_settings", USER_SETTINGS_KEY)) as Row | undefined);
}
export const profileToColumns = (profile: BodyProfile): BodyProfileColumns => ({
  height_cm: profile.heightCm, birth_year: profile.birthYear, sex: profile.sex, body_fat_pct: profile.bodyFatPct,
});
export function publishBodyProfile(): void {
  bus?.dispatchEvent(new Event(BODY_PROFILE_CHANGED_EVENT));
  pageTarget()?.dispatchEvent(new Event(BODY_PROFILE_CHANGED_EVENT));
}
export function subscribeBodyProfile(
  apply: (profile: BodyProfile) => void, onError?: (error: unknown) => void,
): BodyProfileSubscription {
  let live = true;
  const reload = () => {
    void loadBodyProfile().then(
      (next) => { if (!live) return; onError?.(null); apply(next); },
      (error: unknown) => { if (live) onError?.(error); },
    );
  };
  reload();
  const signals = [BODY_PROFILE_CHANGED_EVENT, SYNCED_EVENT];
  for (const signal of signals) bus?.addEventListener(signal, reload);
  const page = pageTarget();
  page?.addEventListener(SYNCED_EVENT, reload);
  return {
    retry: reload,
    stop: () => {
      live = false;
      for (const signal of signals) bus?.removeEventListener(signal, reload);
      page?.removeEventListener(SYNCED_EVENT, reload);
    },
  };
}
export function useBodyProfile(): BodyProfileRead {
  const [read, setRead] = useState<{ profile: BodyProfile | null; status: "loading" | "ready" | "error"; error: unknown }>(
    { profile: null, status: "loading", error: null });
  const subscription = useRef<BodyProfileSubscription | null>(null);
  useEffect(() => {
    const sub = subscribeBodyProfile(
      (profile) => setRead({ profile, status: "ready", error: null }),
      (error) => setRead((prev) => ({ ...prev, status: "error", error })),
    );
    subscription.current = sub;
    return sub.stop;
  }, []);
  const retry = useCallback(() => {
    setRead((prev) => ({ ...prev, status: "loading", error: null }));
    subscription.current?.retry();
  }, []);
  return {
    profile: read.profile, state: read.status === "ready" ? profileState(read.profile) : PROFILE_UNAVAILABLE,
    status: read.status, error: read.error, retry,
  };
}
export async function saveBodyProfile(patch: Partial<BodyProfileColumns>): Promise<BodyProfile> {
  const saved = await mutateUserSettings(accountHandle(), (row) => {
    const rev = typeof row.rev === "number" ? row.rev : null;
    const { rev: _r, user_id: _u, ...stored } = row;
    void _r; void _u;
    const payload = { ...stored, ...patch } as Record<string, unknown>;
    return {
      row: { ...row, ...payload },
      op: {
        op_id: crypto.randomUUID(), entity: "user_settings" as const, entity_id: USER_SETTINGS_KEY,
        kind: rev === null ? "create" as const : "update" as const,
        base_rev: rev, payload, client_ts: new Date().toISOString(),
      },
      result: profileFromRow(payload),
    };
  });
  publishBodyProfile();
  return saved;
}
