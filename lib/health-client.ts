/** Client health reads/mutations with account-scoped localStorage cache for offline view. */
import { TDEE_WINDOW_DAYS } from "@/lib/body-window";
import { combineNights } from "@/lib/health/combine-nights";
import type { Night } from "@/lib/health-week/schema";
import { nextQuestion, storeIfNewest } from "@/lib/health/cached-read";
import type { DailyHealthResponse } from "@/lib/health/contract";
import { followServerWeights } from "@/lib/health/phone-weights";
import { jsonInit } from "@/lib/client-http";
import { accountFetch, accountHandle, accountJson, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { isHealthFeatureOff, readErrorBody } from "@/lib/health/feature-off";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { clearPendingOura } from "@/lib/oura/sync-client";
import { formatUserError, parseRetryAfterHeader } from "@/lib/errors/user-message";
export { isHealthFeatureOff };
const APPLE_SOURCE_KINDS = new Set(["apple_health_shortcut", "health_auto_export", "apple_healthkit"]);
export const APPLE_SYNC_STALE_HOURS = 36;
export const HEALTH_DAILY_CACHE_NAME = "health_daily";
const FOLLOW_MS = 1_000;
export type AppleHealthConnectionState = {
  status: string; detail: string | null; action: "Connect" | "Manage"; hasActiveSource: boolean;
};
export type CachedDaily = { fetchedAt: string; response: DailyHealthResponse };
export type DailyFetch = Awaited<ReturnType<typeof fetchDaily>>;
export class HealthRequestError extends Error {
  constructor(
    public status: number, public code: string | null,
    public serverMessage: string | null, public retryAfterSeconds: number | null = null,
  ) {
    super(serverMessage ?? formatUserError({
      status, code, retryAfterSeconds, subject: "Health sync", fallback: "That did not go through. Try again.",
    }));
    this.name = "HealthRequestError";
  }
}
async function requestError(res: Response): Promise<HealthRequestError> {
  const { code, message } = await readErrorBody(res);
  return new HealthRequestError(res.status, code, message, parseRetryAfterHeader(res.headers.get("retry-after")));
}
function relativeHealthTime(iso: string, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours <= APPLE_SYNC_STALE_HOURS ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
}
export function appleHealthConnectionState(
  sources: DailyHealthResponse["sources"], disabled: boolean, now = new Date(),
): AppleHealthConnectionState {
  const active = sources.filter((source) => !source.revoked && APPLE_SOURCE_KINDS.has(source.kind));
  const hasActiveSource = active.length > 0;
  const action = hasActiveSource ? "Manage" : "Connect";
  if (disabled) return { status: "Not available yet", detail: null, action, hasActiveSource };
  if (!hasActiveSource) return { status: "Not set up", detail: null, action, hasActiveSource };
  const lastReceived = active.map((s) => s.last_received_at)
    .filter((v): v is string => v !== null && Number.isFinite(Date.parse(v)))
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  if (!lastReceived) return { status: "Setup started · waiting for first sync", detail: null, action, hasActiveSource };
  const relative = relativeHealthTime(lastReceived, now);
  return (now.getTime() - Date.parse(lastReceived)) / 3_600_000 <= APPLE_SYNC_STALE_HOURS
    ? { status: `Syncing · last received ${relative}`, detail: null, action, hasActiveSource }
    : { status: `Needs attention · last received ${relative}`, detail: "Open your Shortcut or exporter and run it once.", action, hasActiveSource };
}
const normalizeDays = (response: DailyHealthResponse): DailyHealthResponse => ({
  ...response, days: response.days.map((day) => (day.provenance ? day : { ...day, provenance: {} })),
});
export function readCachedDaily(h: AccountHandle | null): CachedDaily | null {
  if (h === null) return null;
  try {
    const raw = readAccountItem(h, HEALTH_DAILY_CACHE_NAME);
    const parsed = raw ? (JSON.parse(raw) as CachedDaily) : null;
    return parsed && typeof parsed.fetchedAt === "string" && parsed.response
      ? { fetchedAt: parsed.fetchedAt, response: normalizeDays(parsed.response) } : null;
  } catch { return null; }
}
export const writeCachedDaily = (h: AccountHandle, response: DailyHealthResponse, now: Date = new Date()): void => {
  writeAccountItem(h, HEALTH_DAILY_CACHE_NAME, JSON.stringify({ fetchedAt: now.toISOString(), response } satisfies CachedDaily));
};
export async function fetchDaily(
  h: AccountHandle, from: string, to: string, opts: { fetchImpl?: typeof fetch; cache?: boolean; recovery?: boolean; body?: boolean } = {},
): Promise<{ response: DailyHealthResponse | null; fetchedAt: string | null; offline: boolean; disabled: boolean }> {
  const useCache = !opts.recovery && opts.cache !== false; const mine = nextQuestion(), follow = followServerWeights(h);
  const fallback = (offline: boolean, disabled: boolean) => {
    const cached = useCache ? readCachedDaily(h) : null;
    return { response: cached?.response ?? null, fetchedAt: cached?.fetchedAt ?? null, offline, disabled };
  };
  try {
    const recovery = opts.recovery || opts.body ? `&recovery=1&tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}` : "";
    const res = await accountFetch(h, `/api/health/daily?from=${from}&to=${to}${recovery}${opts.body ? "&imports=1" : ""}`, { cache: "no-store" }, { fetchImpl: opts.fetchImpl });
    if (await isHealthFeatureOff(res)) return fallback(false, true);
    if (!res.ok) throw new Error(`daily failed with ${res.status}`);
    const { savedReadings, ...daily } = await accountJson<DailyHealthResponse & { savedReadings?: Night[] }>(h, res);
    const response = normalizeDays(daily);
    const known = readCachedDaily(h)?.response.days ?? [];
    if (useCache) storeIfNewest(h, HEALTH_DAILY_CACHE_NAME, mine, () => writeCachedDaily(h, {
      ...response, days: (opts.body ? response.days.slice(-TDEE_WINDOW_DAYS) : response.days)
        .map(d => ({ ...d, detail: undefined, morning: undefined })),
    })); else assertCurrent(h);
    if (opts.body && savedReadings?.length) response.days = combineNights(response.days, savedReadings);
    // The days are here: a phone whose storage does not answer still shows them.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([follow(response.days, known), new Promise<void>((done) => { timer = setTimeout(done, FOLLOW_MS); })]).finally(() => clearTimeout(timer));
    return { response, fetchedAt: new Date().toISOString(), offline: false, disabled: false };
  } catch (e) {
    rethrowAccountChanged(e);
    return fallback(true, false);
  }
}
async function postJson(h: AccountHandle, url: string, body?: unknown, fetchImpl?: typeof fetch): Promise<Response> {
  const init: RequestInit = body === undefined ? { method: "POST" } : jsonInit("POST", body);
  const res = await accountFetch(h, url, init, fetchImpl ? { fetchImpl } : undefined);
  if (!res.ok) throw await requestError(res);
  return res;
}
export async function issueToken(req: { kind: string; device_label?: string; time_zone?: string }):
  Promise<{ token: string; source: { id: string } }> {
  const h = accountHandle();
  return accountJson(h, await postJson(h, "/api/health/tokens", req));
}
export async function revokeToken(id: string): Promise<void> {
  const res = await accountFetch(accountHandle(), `/api/health/tokens/${id}`, { method: "DELETE" });
  if (!res.ok) throw await requestError(res);
}
export async function connectOura(
  h: AccountHandle, opts: { fetchImpl?: typeof fetch; assign?: (url: string) => void; returnTo?: string; spo2?: boolean; workout?: boolean } = {},
): Promise<void> {
  const res = await postJson(h, "/api/health/oura/start", opts.returnTo || opts.spo2 || opts.workout
    ? { returnTo: opts.returnTo, spo2: opts.spo2, workout: opts.workout } : undefined, opts.fetchImpl);
  const { url } = await accountJson<{ url: string }>(h, res);
  assertCurrent(h);
  (opts.assign ?? ((to: string) => window.location.assign(to)))(url);
}
export async function disconnectOura(): Promise<void> {
  const h = accountHandle();
  await postJson(h, "/api/health/oura/disconnect");
  clearPendingOura(h);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(BODY_CHANGED_EVENT));
    window.dispatchEvent(new Event("jados:oura-synced"));
  }
}
export function bodyDataCard(daily: DailyFetch | null): {
  hidden: boolean; caption: string; canManage: boolean; canEditProfile: boolean;
} {
  if (daily === null) return { hidden: false, caption: "Loading…", canManage: false, canEditProfile: false };
  if (daily.disabled) return { hidden: true, caption: "", canManage: false, canEditProfile: false };
  if (daily.response === null) {
    return { hidden: false, caption: "Couldn’t reach body data — try again when you have a connection.", canManage: false, canEditProfile: false };
  }
  const n = daily.response.sources.length;
  return {
    hidden: false,
    caption: daily.offline ? `${n} source${n === 1 ? "" : "s"} · offline, last synced copy` : `${n} source${n === 1 ? "" : "s"}`,
    canManage: !daily.offline, canEditProfile: true,
  };
}
