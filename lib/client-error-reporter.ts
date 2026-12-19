"use client";
/** Best-effort, account-free crash reporter (capped at 5 deduplicated reports per load). */
import { CLIENT_ERRORS_URL, cleanReport, describeThrown, type ClientErrorReport, type ClientErrorSource } from "@/lib/client-errors";
export const MAX_REPORTS_PER_LOAD = 5;
let sent = 0;
const seen = new Set<string>();
let uninstall: (() => void) | null = null;
export function buildReport(error: unknown, source: ClientErrorSource, now: Date = new Date()): ClientErrorReport {
  const { name, code, digest } = describeThrown(error);
  const route = typeof window === "undefined" ? "/" : window.location.pathname;
  return cleanReport({ source, name, code, digest, route, build: process.env.NEXT_PUBLIC_BUILD_SHA || null, at: now.toISOString() }, now);
}
export function reportClientError(error: unknown, source: ClientErrorSource = "boundary"): boolean {
  try {
    if (typeof window === "undefined" || typeof fetch !== "function") return false;
    const report = buildReport(error, source);
    const key = `${report.source}|${report.name}|${report.code}|${report.route}`;
    if (seen.has(key) || sent >= MAX_REPORTS_PER_LOAD) return false;
    seen.add(key);
    sent += 1;
    void fetch(CLIENT_ERRORS_URL, {
      method: "POST", keepalive: true, credentials: "omit", cache: "no-store",
      headers: { "content-type": "application/json" }, body: JSON.stringify(report),
    }).catch(() => undefined);
    return true;
  } catch { return false; }
}
export function installClientErrorHandlers(): void {
  if (uninstall || typeof window === "undefined") return;
  const onError = (event: ErrorEvent) => {
    if (event.error == null && !event.message) return;
    reportClientError(event.error ?? event.message, "window-error");
  };
  const onRejection = (event: PromiseRejectionEvent) => reportClientError(event.reason, "unhandled-rejection");
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  uninstall = () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}
export function resetClientErrorReporterForTests(): void {
  sent = 0; seen.clear(); uninstall?.(); uninstall = null;
}
