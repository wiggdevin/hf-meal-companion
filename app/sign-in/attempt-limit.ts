// Client-side per-email attempt floor; server enforces IP rate limits.
const windows = new Map<string, { count: number; resetAt: number }>();
const LIMIT = 5;
const WINDOW_MS = 15 * 60 * 1000;

export const SIGN_IN_LIMITED = "Too many tries. Wait a few minutes, then try again.";
export const SIGN_IN_OFFLINE = "Could not reach the sign-in service. Check your connection and try again.";

export function checkAttemptLimit(key: string): string | null {
  const now = Date.now();
  const win = windows.get(key);
  if (!win || now >= win.resetAt || win.count < LIMIT) return null;
  const minutes = Math.max(1, Math.ceil((win.resetAt - now) / 60000));
  return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}

export function recordFailedAttempt(key: string): void {
  const now = Date.now();
  const win = windows.get(key);
  if (!win || now >= win.resetAt) windows.set(key, { count: 1, resetAt: now + WINDOW_MS });
  else win.count += 1;
}

export function resetAttemptLimits(): void { windows.clear(); }
