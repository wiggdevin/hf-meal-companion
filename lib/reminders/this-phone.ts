/** The address that this browser gave out for reminders, and whose it is. It ends when they sign out, or when somebody else signs in here. */
import { leavingFetch, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { safeLocalStorage } from "@/lib/device/account-storage";

const OWNER = "smc:device:reminders-for", ADDRESS = "smc:device:reminders-at", WAIT_MS = 2_000;
const kept = (name: string): string | null => { try { return safeLocalStorage()?.getItem(name) ?? null; } catch { return null; } };
export const addressHere = async (): Promise<PushSubscription | null> =>
  (await globalThis.navigator?.serviceWorker?.getRegistration())?.pushManager?.getSubscription() ?? null;
/** Until it is `sure` that the server has the new address, an older one of the same person stays: that is the one the server knows. */
export function keepOwner(userId: string, endpoint: string, sure: boolean): void {
  try {
    if (sure || keptAddress(userId) === null) safeLocalStorage()?.setItem(ADDRESS, endpoint);
    safeLocalStorage()?.setItem(OWNER, userId);
  } catch { /* ignore */ }
}
export const keptAddress = (userId: string): string | null => (kept(OWNER) === userId ? kept(ADDRESS) : null);
/** Another tab can have kept a newer one. */
export function forgetAddress(endpoint: string): void { if (kept(ADDRESS) === endpoint) safeLocalStorage()?.removeItem(ADDRESS); }

/** Never fails, and never holds up a sign-out for long. */
async function briefly(work: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work.catch(() => undefined), new Promise((done) => { timer = setTimeout(done, WAIT_MS); })]);
  clearTimeout(timer);
}
/** The service of the browser stops taking messages for it, so this works without the server and without a session. */
export const giveUpAddress = (): Promise<void> => briefly((async () => {
  // First of all. When the browser is slow or the page closes, the next start must not take this for an address that changed by itself.
  safeLocalStorage()?.removeItem(ADDRESS);
  await (await addressHere())?.unsubscribe(); safeLocalStorage()?.removeItem(OWNER);
})());
/** Before a sign-out, while there is a session: the server takes this phone off its list. Without it the server finds out when it sends the next reminder. */
export const leaveServer = (userId: string): Promise<void> => briefly((async () => {
  if (kept(OWNER) !== userId) return;
  const endpoint = (await addressHere())?.endpoint ?? kept(ADDRESS);
  if (endpoint) await leavingFetch(userId, "/api/reminders/devices", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint, which: "this" }) });
})());

/** A browser can end the address that it gave out, and says so to nobody. */
async function stillHere(h: AccountHandle): Promise<void> {
  const old = kept(ADDRESS);
  if (old === null || globalThis.Notification?.permission !== "granted" || (await addressHere())?.endpoint === old) return;
  await (await import("./renew")).renewAddress(h, old);
}
// A session can end without a sign-out here. The next person must not get the reminders of the one before.
onAccountReady((h) => {
  const owner = kept(OWNER);
  if (owner !== null) void (owner === h.userId ? stillHere(h).catch(() => undefined) : giveUpAddress());
});
