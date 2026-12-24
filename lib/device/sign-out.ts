// App-initiated sign-out: persists account state via departure before clearing the session and reloading.
import { currentAccountOrNull } from "./account";
import { beginDeparture, departurePhase, isDeparting, type DeparturePhase } from "./departure";
import { pendingTotal, pendingWork } from "./forget";
import { removeStoredSession } from "./stored-session";
import { announce } from "./tab-signal";

type AuthPort = { signOut: () => Promise<{ error: unknown }>; getSession: () => Promise<{ data: { session: unknown } }> };
const sessionUser = (session: unknown): string | null => {
  const id = (session as { user?: { id?: unknown } } | null)?.user?.id;
  return typeof id === "string" ? id : null;
};

/** Offline, the auth client retries for up to 25 seconds; a phone in someone's hand cannot wait that long. */
const AUTH_WAIT_MS = 8_000;
type Settled<T> = { value: T } | { value: null; error: unknown };
const settled = <T>(call: () => Promise<T>): Promise<Settled<T>> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ value: null, error: new Error("timeout") }), AUTH_WAIT_MS);
    Promise.resolve().then(call)
      .then((value) => resolve({ value }), (error: unknown) => resolve({ value: null, error }))
      .finally(() => clearTimeout(timer));
  });

export function signOutHere(auth: AuthPort, userId: string): Promise<DeparturePhase> {
  if (isDeparting() || currentAccountOrNull()?.userId !== userId) return Promise.resolve(departurePhase());
  return beginDeparture({
    announce: true,
    signOut: async () => {
      const first = await settled(() => auth.getSession());
      const before = sessionUser(first.value?.data.session);
      if (before !== null && before !== userId) return "another-account";
      const out = before === null ? null : await settled(() => auth.signOut());
      // Offline, an expired session reads as none and `signOut` keeps it, so the phone's own copy is checked as well.
      const kept = await removeStoredSession(userId);
      if (kept === "another-account") return "another-account";
      // The auth client told nobody about a sign-in removed here, and a tab opened since the first signal missed that one.
      if (kept === "removed") { announce({ type: "leaving", userId }); return; }
      // Nothing was stored: the client's own answer decides, and no answer means the sign-in may still be there.
      for (const step of [first, out]) if (step !== null && "error" in step) throw step.error;
      if (before === null) return;
      const last = await settled(() => auth.getSession());
      if ("error" in last) throw last.error;
      if (sessionUser(last.value.data.session) === userId) throw new Error("session_not_removed");
    },
  });
}

export async function signOutNotice(userId: string): Promise<string | null> {
  const total = pendingTotal(await pendingWork(userId));
  if (total === null) return "Some changes may not be synced yet. They stay on this phone.";
  if (total === 0) return null;
  return total === 1
    ? "1 change is not synced yet. It stays on this phone and sends when you sign in again."
    : `${total} changes are not synced yet. They stay on this phone and send when you sign in again.`;
}
