/** Saves how the agent talks and what it pushes on: the synced settings row first, then the copy that the screens read. */
import { dietPrefsWithAgent, type StoredAgentPrefs } from "@/lib/agent-prefs";
import { accountHandle } from "@/lib/device/account";
import { loadStore, saveStoreFor } from "@/lib/store";
import { announceQueued } from "@/lib/sync/outbox";
import { mutateSavedSettings, settingsOp } from "@/lib/sync/saved-settings";
import type { Store } from "@/lib/types";

export async function saveAgentPrefs(patch: StoredAgentPrefs): Promise<Store> {
  const h = accountHandle();
  await mutateSavedSettings((row) => {
    const rev = typeof row.rev === "number" ? row.rev : null, payload = { diet_prefs: dietPrefsWithAgent(row.diet_prefs, patch) };
    return { row: { ...row, ...payload }, op: settingsOp(rev, payload), result: undefined };
  });
  announceQueued();
  const store = loadStore();
  const next = { ...store, settings: { ...store.settings, dietPrefs: dietPrefsWithAgent(store.settings.dietPrefs, patch) } };
  saveStoreFor(h, next, { silent: true });
  return next;
}
