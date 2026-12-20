/** Offline target-cache re-resolution across local midnight. */
import type { AccountHandle } from "@/lib/device/account";
import { loadStore, saveStoreFor } from "@/lib/store";
import type { Settings, Store } from "@/lib/types";
import { settingsWithTargetRevisions, targetDayFor } from "@/lib/targets/revision";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
function hasDatedRevision(s: Settings): boolean {
  const c = s.activeTargetProfile;
  return (s.targetHistory?.length ?? 0) > 0
    || (!!c && typeof c.revision === "number" && typeof c.effectiveFrom === "string" && ISO_DAY.test(c.effectiveFrom));
}

export function settingsForTargetDay(settings: Settings, today: string): Settings {
  if (settings.activeTargetProfile && typeof settings.activeTargetProfile.revision !== "number") return settings;
  return hasDatedRevision(settings) ? settingsWithTargetRevisions(settings, [], today) : settings;
}
export type TargetDayRollDeps = {
  now?: () => Date;
  load?: () => Store;
  save?: (h: AccountHandle, store: Store, opts: { silent: boolean }) => void;
};

export function refreshTargetDay(h: AccountHandle, today = targetDayFor(), deps: TargetDayRollDeps = {}): boolean {
  const store = (deps.load ?? loadStore)();
  const settings = settingsForTargetDay(store.settings, today);
  if (settings === store.settings) return false;
  try {
    (deps.save ?? saveStoreFor)(h, { ...store, settings }, { silent: true });
    return true;
  } catch {
    return false;
  }
}

export function targetDayRoll(h: AccountHandle, deps: TargetDayRollDeps = {}): () => boolean {
  const now = deps.now ?? (() => new Date());
  let lastDay: string | null = null;
  return () => {
    const today = targetDayFor(now());
    if (today === lastDay) return false;
    lastDay = today;
    return refreshTargetDay(h, today, deps);
  };
}
/** DST-safe milliseconds until just after next local midnight. */
export function msUntilNextLocalDay(now: Date = new Date()): number {
  return Math.max(1000, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1).getTime() - now.getTime());
}
