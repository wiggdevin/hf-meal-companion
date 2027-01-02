/** A coach's invite, or a link to a shopping list, that a brand-new person opened, kept on this phone, for their account only, while
 * they set the account up. */
import { ACCOUNT_KEY_PREFIX, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, safeLocalStorage, writeAccountItem } from "@/lib/device/account-storage";
import { storedSessionGone } from "@/lib/device/stored-session";
import { INVITE_TOKEN } from "@/lib/training/limits";

const KEYS = { coach: "coach-invite", list: "list-invite" } as const, DAY_MS = 86_400_000;
type Kind = keyof typeof KEYS;

export function holdInvite(h: AccountHandle | null, token: string | null, now = Date.now(), kind: Kind = "coach"): void {
  if (h && token && INVITE_TOKEN.test(token)) writeAccountItem(h, KEYS[kind], JSON.stringify({ token, at: now }));
}
/** The code that is kept for this account, for a day. It stays until it is dropped, so that a closed app does not lose it. */
export function heldInvite(h: AccountHandle, now = Date.now(), kind: Kind = "coach"): string | null {
  try {
    const { token, at } = JSON.parse(readAccountItem(h, KEYS[kind]) ?? "null") as { token?: unknown; at?: unknown };
    // A pattern and a subtraction both read an array or a numeral in quotes, so the types are checked first.
    if (typeof token === "string" && INVITE_TOKEN.test(token) && typeof at === "number" && at <= now && now - at < DAY_MS) return token;
  } catch { /* nothing is kept, or nothing that can be read */ }
  removeAccountItem(h, KEYS[kind]); return null;
}
export const dropInvite = (h: AccountHandle, token: string, kind: Kind = "coach"): void => { if (heldInvite(h, Date.now(), kind) === token) removeAccountItem(h, KEYS[kind]); };

/** AuthGate loads this file on every page, and a sign-out, a deletion and a change of account all end in a new page. Only the code of
 *  whoever is signed in there stays, and only for its day. An account that goes on in another tab is still signed in, and a sign-in
 *  that cannot be read for a moment is no sign-out. */
function tidy(): void {
  const store = safeLocalStorage();
  try {
    for (const name of store ? Object.keys(store) : []) {
      const kind = (Object.keys(KEYS) as Kind[]).find((k) => name.endsWith(`:${KEYS[k]}`));
      if (!kind || !name.startsWith(ACCOUNT_KEY_PREFIX)) continue;
      const userId = name.slice(ACCOUNT_KEY_PREFIX.length, -KEYS[kind].length - 1);
      if (storedSessionGone(userId)) store!.removeItem(name); else heldInvite({ userId, epoch: 0 }, Date.now(), kind);
    }
  } catch { /* storage is blocked, so nothing is kept */ }
}
if (typeof window !== "undefined") tidy();
