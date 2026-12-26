/** One edit of the saved `user_settings` row, by a phone that may not have read that row yet. */
import { AccountChanged, accountHandle, type AccountHandle } from "@/lib/device/account";
import { syncOnce } from "./client";
import { allOps, getRow } from "./idb";
import { mutateUserSettings, USER_SETTINGS_KEY } from "./outbox";
import { pendingSettingsOps, readSettingsBaseline } from "./settings";

export const settingsOp = (rev: number | null, payload: Record<string, unknown>) => ({
  op_id: crypto.randomUUID(), entity: "user_settings" as const, entity_id: USER_SETTINGS_KEY,
  kind: rev === null ? "create" as const : "update" as const,
  base_rev: rev, payload, client_ts: new Date().toISOString(),
});
/** Rev 0 is "the account had no saved settings"; another phone may have saved some since. An unsent create means the row was made here. */
async function savedSettingsRead(h: AccountHandle): Promise<boolean> {
  const baseline = await readSettingsBaseline(h);
  if (baseline) return !!baseline.rev;
  return typeof (await getRow(h, "user_settings", USER_SETTINGS_KEY))?.rev === "number"
    && !pendingSettingsOps(await allOps(h)).some((op) => op.base_rev === null);
}
const READ_WAIT_MS = 10_000;
/** An edit of one setting sends the settings next to it along (the other water goal, the diet switches), so a phone that never read the saved ones must read them first. */
export async function mutateSavedSettings<T>(mutate: Parameters<typeof mutateUserSettings<T>>[1]): Promise<T> {
  const h = accountHandle();
  if (!(await savedSettingsRead(h))) {
    const read = syncOnce(h).then(({ pull }) => !pull.hasMore, (e: unknown) => { if (e instanceof AccountChanged) throw e; return false; });
    const whole = await Promise.race([read, new Promise<false>((done) => setTimeout(done, READ_WAIT_MS, false))]);
    if (!whole && !(await savedSettingsRead(h))) throw new Error("The saved settings are not on this device yet.");
  }
  return mutateUserSettings(h, mutate);
}
