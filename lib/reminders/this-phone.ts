/** The address that this browser gave out for reminders, and whose it is. It ends when they sign out, or when somebody else signs in here. */
import { onAccountReady } from "@/lib/device/account";
import { safeLocalStorage } from "@/lib/device/account-storage";

const OWNER = "smc:device:reminders-for", WAIT_MS = 2_000;
export const addressHere = async (): Promise<PushSubscription | null> =>
  (await globalThis.navigator?.serviceWorker?.getRegistration())?.pushManager?.getSubscription() ?? null;
export function keepOwner(userId: string): void { try { safeLocalStorage()?.setItem(OWNER, userId); } catch { /* ignore */ } }

/** The push service stops taking messages for this browser, so this works without the server and without a session. It never fails and never holds up a sign-out for long. */
export async function giveUpAddress(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const gone = addressHere().then(async (address) => { await address?.unsubscribe(); safeLocalStorage()?.removeItem(OWNER); });
  await Promise.race([gone.catch(() => undefined), new Promise((done) => { timer = setTimeout(done, WAIT_MS); })]);
  clearTimeout(timer);
}
// A session can end without a sign-out here. The next person must not get the reminders of the one before.
onAccountReady(({ userId }) => {
  let owner: string | null = null;
  try { owner = safeLocalStorage()?.getItem(OWNER) ?? null; } catch { /* ignore */ }
  if (owner !== null && owner !== userId) void giveUpAddress();
});
