/** Saves how the agent talks and what it pushes on: the synced settings row first, then the copy that the screens read. */
import { agentPrefsOf, dietPrefsWithAgent, type StoredAgentPrefs } from "@/lib/agent-prefs";
import { accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { loadStore, saveStoreFor } from "@/lib/store";
import { getRow } from "@/lib/sync/idb";
import { announceQueued, USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import { mutateSavedSettings, settingsOp } from "@/lib/sync/saved-settings";
import type { Store } from "@/lib/types";

/** The copy that the screens read, with these choices. */
function keepOnPhone(h: AccountHandle, patch: StoredAgentPrefs): Store {
  const store = loadStore(), { dietPrefs } = store.settings;
  const next = { ...store, settings: { ...store.settings, dietPrefs: { ...dietPrefsWithAgent(dietPrefs, patch), flags: dietPrefs?.flags ?? [] } } };
  saveStoreFor(h, next, { silent: true });
  return next;
}
/** An app from before these choices read the settings row without them, and an update does not read it again. Takes them from the row; null when the copy has them. */
export async function readAgentPrefs(): Promise<Store | null> {
  const h = accountHandle(), row = await getRow(h, "user_settings", USER_SETTINGS_KEY);
  const saved = agentPrefsOf(row?.diet_prefs);
  if (!row || JSON.stringify(saved) === JSON.stringify(agentPrefsOf(loadStore().settings.dietPrefs))) return null;
  assertCurrent(h);
  return keepOnPhone(h, saved);
}
export async function saveAgentPrefs(patch: StoredAgentPrefs): Promise<Store> {
  const h = accountHandle();
  await mutateSavedSettings((row) => {
    const rev = typeof row.rev === "number" ? row.rev : null, payload = { diet_prefs: dietPrefsWithAgent(row.diet_prefs, patch) };
    return { row: { ...row, ...payload }, op: settingsOp(rev, payload), result: undefined };
  });
  assertCurrent(h); announceQueued();
  return keepOnPhone(h, patch);
}
