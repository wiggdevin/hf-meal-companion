// App-initiated sign-out: persists account state via departure before clearing the session and reloading.
import { currentAccountOrNull } from "./account";
import { beginDeparture, departurePhase, isDeparting, type DeparturePhase } from "./departure";
import { pendingTotal, pendingWork } from "./forget";
import { removeStoredSession } from "./stored-session";

type AuthPort = { signOut: () => Promise<{ error: unknown }>; getSession: () => Promise<{ data: { session: unknown } }> };
const sessionUser = (session: unknown): string | null => {
  const id = (session as { user?: { id?: unknown } } | null)?.user?.id;
  return typeof id === "string" ? id : null;
};

export function signOutHere(auth: AuthPort, userId: string): Promise<DeparturePhase> {
  if (isDeparting() || currentAccountOrNull()?.userId !== userId) return Promise.resolve(departurePhase());
  return beginDeparture({
    announce: true,
    signOut: async () => {
      const before = sessionUser((await auth.getSession()).data.session);
      if (before !== null && before !== userId) return "another-account";
      if (before !== null) await auth.signOut();
      // Offline, an expired session reads as none and `signOut` keeps it, so the phone's own copy is checked as well.
      if ((await removeStoredSession(userId)) === "another-account") return "another-account";
      if (before === null) return;
      if (sessionUser((await auth.getSession()).data.session) === userId) throw new Error("session_not_removed");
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
