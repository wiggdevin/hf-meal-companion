"use client";

import { accountFetch, accountHandle, accountJson, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { normalizePreferenceFlags, type PreferenceFlag } from "@/lib/profile/onboarding-state";
import { readDietFlags } from "@/lib/profile/stored-diet-flags";
import { loadStore, saveStore } from "@/lib/store";
import type { ProfileDietPrefs } from "@/lib/sync/user-settings";
import { flushOutboxNow, syncOnce } from "@/lib/sync/client";
import { mutateUserSettings, USER_SETTINGS_KEY } from "@/lib/sync/outbox";

/** `unreadable`: the saved list holds something this version does not know, so the server clears no food for it. */
export type DietState = { dietPrefs: ProfileDietPrefs | null; rev: number; unreadable?: true };
/** Knows the old name "no_nuts" (no peanuts), so a save never drops it. */
const validFlags = (value: unknown): PreferenceFlag[] =>
  Array.isArray(value) ? normalizePreferenceFlags(value.filter((f): f is string => typeof f === "string")) : [];

export async function loadDiet(h: AccountHandle = accountHandle()): Promise<DietState> {
  const res = await accountFetch(h, "/api/foods/diet", { cache: "no-store" }, { budget: "prefs" });
  if (!res.ok) throw new Error("Could not load diet settings.");
  const body = await accountJson<{ dietPrefs: ProfileDietPrefs | null; rev: number }>(h, res);
  return { dietPrefs: body.dietPrefs ? { ...body.dietPrefs, flags: validFlags(body.dietPrefs.flags) } : null, rev: body.rev,
    ...(readDietFlags(body.dietPrefs).readable ? {} : { unreadable: true as const }) };
}

export async function saveDiet(flags: readonly PreferenceFlag[], baseRev: number): Promise<DietState> {
  const h = accountHandle();
  if (!await flushOutboxNow(h)) throw new Error("Pending profile changes need to sync before changing diet style.");
  await syncOnce(h);
  assertCurrent(h);
  const before = await loadDiet(h);
  if (before.rev !== baseRev) throw new Error("Diet settings changed elsewhere. Reload and review them.");
  assertCurrent(h);
  await mutateUserSettings(h, (row) => {
    const rev = typeof row.rev === "number" ? row.rev : null;
    if (rev !== before.rev) throw new Error("Diet settings changed during sync. Reload and review them.");
    const payload = { diet_prefs: { ...(before.dietPrefs ?? {}), flags: validFlags(flags) } };
    return {
      row: { ...row, ...payload },
      op: { op_id: crypto.randomUUID(), entity: "user_settings" as const, entity_id: USER_SETTINGS_KEY, kind: rev === null ? "create" as const : "update" as const, base_rev: rev, payload, client_ts: new Date().toISOString() },
      result: undefined,
    };
  });
  if (!await flushOutboxNow(h)) throw new Error("Diet change is queued on this device. Reconnect and check before editing again.");
  assertCurrent(h);
  const saved = await loadDiet(h);
  if (JSON.stringify(validFlags(saved.dietPrefs?.flags)) !== JSON.stringify(validFlags(flags))) {
    throw new Error("Diet settings changed during sync. Reload and review them.");
  }
  const current = loadStore();
  saveStore({ ...current, settings: { ...current.settings, dietPrefs: saved.dietPrefs } });
  return saved;
}
