import { accountFetch, accountJson, currentAccountOrNull, isAccountReady, isCurrent, onAccountReady } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import { refreshDue, refreshOnVisit } from "./auto-refresh";

/** Foreground visits only. Read a connection flag, never another screen's health data. */
export function watchOuraVisits() {
  let stopped = false, checking: number | undefined;
  const visit = async () => {
    const h = currentAccountOrNull(), day = todayIso();
    if (stopped || !h || !isAccountReady() || checking === h.epoch || !refreshDue(h, day)) return;
    checking = h.epoch;
    try {
      const res = await accountFetch(h, "/api/health/daily?ouraLinked=1", { cache: "no-store" });
      if (!res.ok) return;
      const { linked } = await accountJson<{ linked: boolean }>(h, res);
      if (!stopped && linked === true && isCurrent(h) && isAccountReady()) await refreshOnVisit(h, day);
    } catch {
      // Offline, or switched accounts in flight. The next visit retries.
    } finally { if (checking === h.epoch) checking = undefined; }
  };
  const off = onAccountReady(() => void visit());
  window.addEventListener("online", visit);
  window.addEventListener("focus", visit);
  document.addEventListener("visibilitychange", visit);
  return () => {
    stopped = true;
    off();
    window.removeEventListener("online", visit);
    window.removeEventListener("focus", visit);
    document.removeEventListener("visibilitychange", visit);
  };
}
