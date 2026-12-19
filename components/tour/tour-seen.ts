import type { AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";

export const TOUR_SEEN_NAME = "tour:seen:v1";
export const TOUR_OPEN_EVENT = "tour-open-requested";
export type TourOpenDetail = { origin: Element | null };

export function requestTour(origin: Element | null = null): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent<TourOpenDetail>(TOUR_OPEN_EVENT, { detail: { origin } }));
}

export const hasSeenTour = (h: AccountHandle) => readAccountItem(h, TOUR_SEEN_NAME) !== null;

/** Returns `unseen` only when storage is proven writable; otherwise `unknown` skips auto-open. */
export function readTourSeen(h: AccountHandle): "seen" | "unseen" | "unknown" {
  try {
    if (hasSeenTour(h)) return "seen";
    const probe = String(Date.now());
    writeAccountItem(h, "tour:probe", probe);
    const back = readAccountItem(h, "tour:probe");
    removeAccountItem(h, "tour:probe");
    return back === probe ? "unseen" : "unknown";
  } catch { return "unknown"; }
}

export function markTourSeen(h: AccountHandle, now: Date = new Date()): void {
  try { writeAccountItem(h, TOUR_SEEN_NAME, now.toISOString()); } catch { /* account changed */ }
}

export function shouldAutoOpenTour(input: { onboardedAt: string | null | undefined; seen: "seen" | "unseen" | "unknown" }) {
  return Boolean(input.onboardedAt) && input.seen === "unseen";
}
