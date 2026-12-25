import { assertCurrent, currentAccountOrNull } from "@/lib/device/account";
import { applySetTargets, applyUpdateProfile, syncProfileSettings } from "@/lib/coach/apply-profile";
import type { ApplyResult } from "@/lib/coach/apply-shared";
import { loadStore, saveStore } from "@/lib/store";
import type { Settings, Store } from "@/lib/types";

type ProfileWriteAction = Omit<Parameters<typeof applyUpdateProfile>[0], "actionId" | "flagged">;
type TargetWriteAction = Omit<Parameters<typeof applySetTargets>[0], "actionId" | "flagged">;
export type ProfilePatch = Partial<Pick<Settings,
  "heightCm" | "heightUnit" | "weightKg" | "weightUnit" | "birthYear" | "sex" | "bodyFatPct"
  | "bodyFatSource" | "bodyFatMeasuredOn" | "activityLevel" | "goal" | "goalRateBpWeek" | "trainingWeekdays">>;
export type TargetPin = Omit<TargetWriteAction, "kind">;
export type SettingsWriteDeps = {
  applyProfile: (action: ProfileWriteAction) => Promise<ApplyResult>;
  applyTargets: (action: TargetWriteAction) => Promise<ApplyResult>;
  syncProfile: typeof syncProfileSettings; load: typeof loadStore; save: typeof saveStore;
};
const WRITE_DEPS: SettingsWriteDeps = {
  applyProfile: (a) => applyUpdateProfile({ ...a, actionId: "settings", flagged: [] }),
  applyTargets: (a) => applySetTargets({ ...a, actionId: "settings", flagged: [] }),
  syncProfile: syncProfileSettings, load: loadStore, save: saveStore,
};
const ACTION_KEYS = new Set<string>(["heightCm", "weightKg", "birthYear", "sex", "bodyFatPct",
  "bodyFatSource", "bodyFatMeasuredOn", "activityLevel", "goal", "goalRateBpWeek", "trainingWeekdays"]);

export async function persistProfilePatch(current: Store, patch: ProfilePatch, deps: SettingsWriteDeps = WRITE_DEPS): Promise<Store> {
  const action: Record<string, unknown> = {}, direct: ProfilePatch = {};
  for (const [k, v] of Object.entries(patch) as Array<[keyof ProfilePatch, unknown]>) {
    if (k === "heightUnit" || k === "weightUnit") Object.assign(direct, { [k]: v });
    else if (ACTION_KEYS.has(k)) action[k] = v;
  }
  const h = currentAccountOrNull(), check = () => { if (h !== null) assertCurrent(h); };
  let latest = current;
  if (Object.keys(action).length) {
    const r = await deps.applyProfile({ kind: "update_profile", ...action } as ProfileWriteAction);
    check();
    if (r.status === "failed") throw new Error(r.reason);
    latest = deps.load();
  }
  if (Object.keys(direct).length) {
    const withUnits = (store: Store): Store => ({ ...store, settings: { ...store.settings, ...direct } });
    check();
    await deps.syncProfile(withUnits(latest).settings, h ?? undefined, Object.keys(direct) as (keyof Settings)[]);
    check(); latest = withUnits(deps.load()); deps.save(latest); // Another save can have landed meanwhile.
  }
  return latest;
}

export async function persistTargetPin(pin: TargetPin, deps: SettingsWriteDeps = WRITE_DEPS): Promise<Store> {
  const h = currentAccountOrNull();
  const r = await deps.applyTargets({ kind: "set_targets", ...pin });
  if (h !== null) assertCurrent(h);
  if (r.status === "failed") throw new Error(r.reason);
  return deps.load();
}
