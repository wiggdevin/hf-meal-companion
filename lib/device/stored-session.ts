// The sign-in as this phone stores it. The auth client reports "no session" for an expired one it could not refresh, and keeps it.
import { combineChunks, isChunkLike, parseCookieHeader, serializeCookieHeader, stringFromBase64URL, DEFAULT_COOKIE_OPTIONS } from "@supabase/ssr";

const PREFIX = "base64-";
/** The auth client's own default key: `sb-<project>-auth-token`. */
const storageKey = (): string | null => {
  try { return `sb-${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname.split(".")[0]}-auth-token`; } catch { return null; }
};
const stored = (key: string) => parseCookieHeader(document.cookie).filter((c) => isChunkLike(c.name, key));

async function ownerOf(key: string, cookies: ReturnType<typeof stored>): Promise<string | null> {
  const raw = await combineChunks(key, (name) => cookies.find((c) => c.name === name)?.value);
  try {
    const text = raw?.startsWith(PREFIX) ? stringFromBase64URL(raw.slice(PREFIX.length)) : raw;
    const id = (JSON.parse(text ?? "null") as { user?: { id?: unknown } } | null)?.user?.id;
    return typeof id === "string" ? id : null;
  } catch { return null; }
}

/** Removes the stored sign-in unless it is another account's. One that names no owner goes too. */
export async function removeStoredSession(userId: string): Promise<"none" | "removed" | "another-account"> {
  const key = storageKey();
  if (key === null || typeof document === "undefined" || stored(key).length === 0) return "none";
  for (let tries = 0; tries < 5; tries += 1) {
    const cookies = stored(key);
    if (cookies.length === 0) return "removed";
    const owner = await ownerOf(key, cookies);
    if (owner !== null && owner !== userId) return "another-account";
    // Another tab may have signed someone in while the owner was read: only what was read is removed.
    if (JSON.stringify(stored(key)) !== JSON.stringify(cookies)) continue;
    for (const { name } of cookies) document.cookie = serializeCookieHeader(name, "", { ...DEFAULT_COOKIE_OPTIONS, secure: true, maxAge: 0 });
  }
  if (stored(key).length > 0) throw new Error("session_not_removed");
  return "removed";
}
