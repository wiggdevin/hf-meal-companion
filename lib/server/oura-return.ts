// The return path inside the Oura OAuth state. Only the callback route reads it, so it stays out of the browser files.
import { safeReturnTo } from "@/lib/health/oura-return";
const DEFAULT_RETURN = "/settings";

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
