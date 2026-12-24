// The sign-in as this phone stores it. The auth client reports "no session" for an expired one it could not refresh, and keeps it.
import { isChunkLike, parseCookieHeader, serializeCookieHeader, stringFromBase64URL, DEFAULT_COOKIE_OPTIONS } from "@supabase/ssr";

const PREFIX = "base64-";
/** The auth client's own default key: `sb-<project>-auth-token`. */
const storageKey = (): string | null => {
  try { return `sb-${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname.split(".")[0]}-auth-token`; } catch { return null; }
};
const stored = (key: string) => parseCookieHeader(document.cookie).filter((c) => isChunkLike(c.name, key));

type StoredUser = { id: string; email: string | null };
function userOf(key: string, cookies: ReturnType<typeof stored>): StoredUser | null {
  const part = (name: string) => cookies.find((c) => c.name === name)?.value;
  let raw = part(key) ?? "";
  if (!raw) for (let i = 0, next = part(`${key}.0`); next; next = part(`${key}.${i += 1}`)) raw += next;
  try {
    const text = raw.startsWith(PREFIX) ? stringFromBase64URL(raw.slice(PREFIX.length)) : raw;
    const user = (JSON.parse(text) as { user?: { id?: unknown; email?: unknown } } | null)?.user;
    return typeof user?.id === "string" && user.id !== "" ? { id: user.id, email: typeof user.email === "string" ? user.email : null } : null;
  } catch { return null; }
}

/** Whose sign-in this phone still holds, expired or not. The auth client removes it on a sign-out or a refused refresh. */
export function storedUser(): StoredUser | null {
  const key = storageKey();
  if (key === null || typeof document === "undefined") return null;
  try { return userOf(key, stored(key)); } catch { return null; } // A browser that blocks cookies throws on the read.
}
export const storedSessionUser = (): string | null => storedUser()?.id ?? null;

/** Nothing is stored, or it is someone else's. A part of a sign-in proves nothing: another tab may just be rewriting it.
 * Blocked cookies count as gone: the auth client keeps the sign-in there, so nobody can be signed in without them. */
export function storedSessionGone(userId: string | null): boolean {
  const key = storageKey();
  if (key === null || typeof document === "undefined") return false;
  try {
    const cookies = stored(key), owner = userOf(key, cookies)?.id ?? null;
    return cookies.length === 0 || (owner !== null && owner !== userId);
  } catch { return true; }
}

/** Removes the stored sign-in unless it is another account's. One that names no owner goes too. */
export async function removeStoredSession(userId: string): Promise<"none" | "removed" | "another-account"> {
  const key = storageKey();
  if (key === null || typeof document === "undefined" || stored(key).length === 0) return "none";
  for (let tries = 0; tries < 5; tries += 1) {
    const cookies = stored(key);
    if (cookies.length === 0) return "removed";
    const owner = userOf(key, cookies)?.id ?? null;
    if (owner !== null && owner !== userId) return "another-account";
    // Another tab may have signed someone in while the owner was read: only what was read is removed.
    if (JSON.stringify(stored(key)) !== JSON.stringify(cookies)) continue;
    for (const { name } of cookies) document.cookie = serializeCookieHeader(name, "", { ...DEFAULT_COOKIE_OPTIONS, secure: true, maxAge: 0 });
  }
  if (stored(key).length > 0) throw new Error("session_not_removed");
  return "removed";
}
