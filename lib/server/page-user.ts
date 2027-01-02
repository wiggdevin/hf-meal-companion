import "server-only";
import { createServerClient } from "@supabase/ssr";
import { parseCookieHeader } from "@/lib/supabase/server";

/** A page cannot store a renewed sign-in, and renewing it here would use up the one that the phone holds. */
const withoutRenewal: typeof fetch = async (input, init) => {
  const { pathname } = new URL(input instanceof Request ? input.url : input);
  return pathname.endsWith("/auth/v1/token") ? Response.json({ error_code: "not_renewed_here" }, { status: 400 }) : fetch(input, init);
};

/**
 * Whose sign-in a request to a public page carries: null for nobody, undefined when it cannot be told, such as
 * for one that has run out. For counting, and for hiding a page that holds nothing itself. It gives no access to
 * anything: a route uses `requireUser`.
 */
export async function pageUserId(headers: Headers): Promise<string | null | undefined> {
  const cookies = parseCookieHeader(headers.get("cookie"));
  if (!cookies.some(({ name }) => /^sb-.+-auth-token(\.\d+)?$/.test(name))) return null;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return undefined;
  try {
    const client = createServerClient(url, key, { global: { fetch: withoutRenewal }, cookies: { getAll: () => cookies, setAll: () => {} } });
    const sub = (await client.auth.getClaims()).data?.claims?.sub;
    return typeof sub === "string" && sub !== "" ? sub : undefined;
  } catch { return undefined; }
}
