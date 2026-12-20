// Account-scoped localStorage (`smc:u:<userId>:<name>`); stale handles throw on write, blocked storage fails soft.
import { ACCOUNT_KEY_PREFIX, accountKey, assertCurrent, type AccountHandle } from "./account";

export const DEVICE_KEYS: readonly string[] = [
  "smc:body_capability", "meal-companion:install-prompt-dismissed", "smc:device:accounts",
  "smc:device:signal", "smc:device:ground",
];

export const safeLocalStorage = (): Storage | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };

export function readAccountItem(h: AccountHandle, name: string): string | null {
  try { return safeLocalStorage()?.getItem(accountKey(h, name)) ?? null; } catch { return null; }
}

export function writeAccountItem(h: AccountHandle, name: string, value: string): boolean {
  assertCurrent(h);
  try {
    const store = safeLocalStorage();
    if (!store) return false;
    store.setItem(accountKey(h, name), value);
    return true;
  } catch { return false; }
}

export function removeAccountItem(h: AccountHandle, name: string): void {
  try { safeLocalStorage()?.removeItem(accountKey(h, name)); } catch { /* ignore */ }
}

export function listAccountKeys(userId: string): string[] {
  const store = safeLocalStorage();
  if (!store) return [];
  const prefix = `${ACCOUNT_KEY_PREFIX}${userId}:`;
  const keys: string[] = [];
  try {
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
  } catch { return []; }
  return keys;
}
