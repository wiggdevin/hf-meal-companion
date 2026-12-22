"use client";
// Data hook for Today's Body card: reads the viewed date via fetchDaily plus nightly expenditure.
import { useEffect, useState } from "react";
import { currentAccountOrNull } from "@/lib/device/account";
import { fetchExpenditure } from "@/lib/estimator-client";
import { fetchDaily } from "@/lib/health-client";
import { TDEE_WINDOW_DAYS } from "@/lib/body-window";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { DailyHealthResponse, DailyHealthRow } from "@/lib/health/contract";
import type { ExpenditureResponse } from "@/lib/api-types";

export { TDEE_WINDOW_DAYS };
const SOURCE_LABELS: Record<string, string> = {
  apple_health_shortcut: "Phone update", health_auto_export: "Apple Health",
  apple_healthkit: "Apple Health", oura: "Oura", manual: "Typed in",
};
export const sourceLabel = (kind: string): string => SOURCE_LABELS[kind] ?? "Other";

export type TodayBodyState = {
  localDate: string | null; row: DailyHealthRow | null; days: DailyHealthRow[];
  estimate: ExpenditureResponse | null; loading: boolean; offline: boolean; fetchedAt: string | null; stale: boolean;
};
export const INITIAL_TODAY_BODY: TodayBodyState = {
  localDate: null, row: null, days: [], estimate: null, loading: true, offline: false, fetchedAt: null, stale: false,
};

export const pickDay = (days: DailyHealthResponse["days"] | null | undefined, localDate: string): DailyHealthRow | null =>
  days?.find((day) => day.local_date === localDate) ?? null;
export const applyDays = (state: TodayBodyState, localDate: string, days: DailyHealthResponse["days"] | null | undefined, offline = false, fetchedAt: string | null = null): TodayBodyState =>
  ({ ...state, localDate, row: pickDay(days, localDate), days: days ?? [], offline, fetchedAt, loading: false });
export const viewedDate = (state: TodayBodyState, localDate: string): TodayBodyState =>
  state.localDate === localDate ? state : { localDate, row: null, days: [], estimate: state.estimate, stale: state.stale, offline: false, fetchedAt: null, loading: true };

export function shiftDate(localDate: string, days: number): string {
  const d = new Date(`${localDate}T00:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function useTodayBody(localDate: string, enabled = true): TodayBodyState {
  const [state, setState] = useState<TodayBodyState>(INITIAL_TODAY_BODY);
  useEffect(() => {
    const h = enabled ? currentAccountOrNull() : null;
    if (!h) return;
    let live = true, asked = 0, shown = 0; // The newest live answer stands; a stored copy fills in only until one comes.
    const readDays = () => {
      const mine = ++asked;
      void fetchDaily(h, shiftDate(localDate, -(TDEE_WINDOW_DAYS - 1)), localDate)
        .then((res) => { if (live && (res.offline ? !shown : mine > shown)) { if (!res.offline) shown = mine; setState((prev) => applyDays(prev, localDate, res.response?.days, res.offline, res.fetchedAt)); } }).catch(() => {});
    };
    readDays(); window.addEventListener(SYNCED_EVENT, readDays);
    void fetchExpenditure(h)
      .then((res) => { if (live) setState((prev) => ({ ...prev, estimate: res?.value ?? null, stale: res?.stale ?? false })); }).catch(() => {});
    return () => { live = false; window.removeEventListener(SYNCED_EVENT, readDays); };
  }, [localDate, enabled]);
  return viewedDate(state, localDate);
}
