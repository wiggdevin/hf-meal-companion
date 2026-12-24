// Allowlisted same-origin redirect target after Oura OAuth consent (prevents open redirects).
const OURA_RETURN_PATHS: readonly string[] = ["/", "/settings", "/onboarding", "/train", "/body", "/foods"];

export function safeReturnTo(value: unknown, origin: string): string | null {
  if (typeof value !== "string" || !value || value.length > 512 || /[\\\u0000-\u001f\u007f]/.test(value) || value.startsWith("//")) return null;
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || url.username || url.password || !OURA_RETURN_PATHS.includes(url.pathname)) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return null; }
}
