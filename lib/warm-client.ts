/** Best-effort foreground warming for `/api/warm` and idle hot routes (10 min cooldown). */
import { fetchWithDeadline } from "@/lib/fetch-with-deadline";
export const WARM_URL = "/api/warm";
export const WARM_ROUTES = [
  "/api/log/propose", "/api/foods/barcode", "/api/coach", "/api/log/commit", "/api/foods/search",
] as const;
export const ROUTES_IDLE_MS = 10 * 60_000;
let routesWarmedAt: number | null = null;
export function resetWarmState(): void { routesWarmedAt = null; }
async function touch(url: string, method: "GET" | "HEAD", fetchImpl?: typeof fetch): Promise<void> {
  try { await fetchWithDeadline("sign", url, { method, cache: "no-store", keepalive: true }, { fetchImpl }); }
  catch { /* warming is best-effort */ }
}
export async function pingWarm(opts: { fetchImpl?: typeof fetch; now?: number } = {}): Promise<void> {
  const doFetch = opts.fetchImpl ?? (typeof fetch === "function" ? fetch : null);
  if (!doFetch) return;
  const now = opts.now ?? Date.now();
  const routes = routesWarmedAt === null || now - routesWarmedAt > ROUTES_IDLE_MS;
  if (routes) routesWarmedAt = now;
  await Promise.all([
    touch(WARM_URL, "GET", doFetch),
    ...(routes ? WARM_ROUTES.map((url) => touch(url, "HEAD", doFetch)) : []),
  ]);
}
