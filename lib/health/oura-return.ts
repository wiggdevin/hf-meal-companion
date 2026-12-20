// Allowlisted same-origin redirect target after Oura OAuth consent (prevents open redirects).
const OURA_RETURN_PATHS: readonly string[] = ["/", "/settings", "/onboarding", "/train", "/body", "/foods"];
const DEFAULT_RETURN = "/settings";

export function safeReturnTo(value: unknown, origin: string): string | null {
  if (typeof value !== "string" || !value || value.length > 512 || /[\\\u0000-\u001f\u007f]/.test(value) || value.startsWith("//")) return null;
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || url.username || url.password || !OURA_RETURN_PATHS.includes(url.pathname)) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return null; }
}

export function oauthReturnTo(state: string | null, origin: string): string {
  const encoded = state?.split(".", 2)[1];
  if (!encoded || encoded.length > 700) return DEFAULT_RETURN;
  try { return safeReturnTo(Buffer.from(encoded, "base64url").toString("utf8"), origin) ?? DEFAULT_RETURN; }
  catch { return DEFAULT_RETURN; }
}

export function ouraReturnUrl(state: string | null, origin: string): URL {
  const url = new URL(oauthReturnTo(state, origin), origin);
  return url.origin === origin ? url : new URL(DEFAULT_RETURN, origin);
}
