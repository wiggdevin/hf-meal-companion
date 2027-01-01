import { accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import type { Night } from "@/lib/health-week/schema";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";

type Sync = { counts: { inserted: number; updated: number; skipped: number }; partial: boolean; nights: Night[] };

// A pending or failed pull must not unlock progression on a second screen.
const pendingKey = "routine:oura-pending";
export function waitingForOura(h: AccountHandle, now = Date.now()) {
  const at = Number(readAccountItem(h, pendingKey));
  return at > 0 && now - at < 3600000;
}

export async function refreshOura(h: AccountHandle, preview: boolean) {
  writeAccountItem(h, pendingKey, String(Date.now()));
  const res = await accountFetch(h, "/api/health/oura/sync" + (preview ? "?preview=1" : ""),
    { method: "POST", cache: "no-store" }, { budget: "publish" });
  if (!res.ok) {
    const message = res.status === 409 ? "Connect Oura in Settings first."
      : res.status === 429 ? "Too many refreshes. Wait an hour and try again."
      : res.status === 503 ? "Device sync is unavailable. Use a CSV export instead."
      : "Couldn’t sync. Try again or reconnect Oura in Settings.";
    return { message, result: null };
  }
  const result = await accountJson<Sync>(h, res);
  removeAccountItem(h, pendingKey);
  window.dispatchEvent(new Event(BODY_CHANGED_EVENT));
  window.dispatchEvent(new Event("jados:oura-synced"));
  const count = result.counts.inserted + result.counts.updated + result.counts.skipped;
  const message = count ? "Oura refreshed the past 30 days." : "No readings yet. Sync your ring with the Oura app and try again.";
  return { result, message: message + (result.partial ? " Some optional readings were unavailable." : "") };
}
