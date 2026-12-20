// Post-deletion departure that clears the account's IDB database, web storage keys, and device registry entry.
import { currentAccountOrNull } from "./account";
import { listAccountKeys, safeLocalStorage } from "./account-storage";
import { beginDeparture, departurePhase, isDeparting, type DeparturePhase } from "./departure";
import { DEVICE_ACCOUNTS_KEY } from "./forget";
import { accountDbName } from "@/lib/sync/idb";

const [DELETED_LANDING, ERASE_DB_BUDGET_MS] = ["/sign-in?deleted=1", 3_000];
type AuthPort = { signOut: (opts?: { scope?: "global" | "local" | "others" }) => Promise<{ error: unknown }> };

function removeNamedKeys(store: Storage | null, userId: string, extra: string[] = []): void {
  if (!store) return;
  try {
    const named: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key?.includes(userId)) named.push(key);
    }
    for (const key of new Set([...extra, ...named])) store.removeItem(key);
  } catch { /* ignore */ }
}

export function eraseAccountStorage(userId: string): void {
  let sess: Storage | null = null;
  try { sess = typeof sessionStorage === "undefined" ? null : sessionStorage; } catch { sess = null; }
  removeNamedKeys(sess, userId);
  const store = safeLocalStorage();
  if (!store) return;
  removeNamedKeys(store, userId, listAccountKeys(userId));
  try {
    const registry = JSON.parse(store.getItem(DEVICE_ACCOUNTS_KEY) ?? "[]") as unknown;
    if (Array.isArray(registry)) store.setItem(DEVICE_ACCOUNTS_KEY, JSON.stringify(registry.filter((r) => (r as { userId?: unknown } | null)?.userId !== userId)));
  } catch { /* ignore */ }
}

function eraseAccountDb(userId: string, budgetMs = ERASE_DB_BUDGET_MS): Promise<void> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") { resolve(); return; }
    const timer = setTimeout(resolve, budgetMs);
    const done = () => { clearTimeout(timer); resolve(); };
    try {
      const req = indexedDB.deleteDatabase(accountDbName(userId));
      req.onsuccess = done; req.onerror = done; req.onblocked = done;
    } catch { done(); }
  });
}

export function eraseDeletedAccountHere(auth: AuthPort, userId: string): Promise<DeparturePhase> {
  if (isDeparting() || currentAccountOrNull()?.userId !== userId) return Promise.resolve(departurePhase());
  return beginDeparture({
    announce: true, reloadTo: DELETED_LANDING,
    signOut: async () => {
      await auth.signOut({ scope: "local" });
      await eraseAccountDb(userId);
      eraseAccountStorage(userId);
    },
  });
}
