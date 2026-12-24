"use client";
// Data hook for "Your week": 28-day window of store intake, water rows, and uncached health rows.
import { useEffect, useMemo, useState } from "react";
import { currentAccountOrNull } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { readHealthWindow, readWaterGoal, readWaterWindow, type HealthWindow } from "@/lib/trends/sources";
import { buildTrendDays, windowDates, type TrendDay } from "@/lib/trends/series";
import type { DayType, Store } from "@/lib/types";

const TREND_WINDOW_DAYS = 28;
type WaterRead = { key: string; cups: Map<string, number> | null; goal: ((date: string, dayType: DayType, store?: Store) => number) | null };

export function useTrends({ store, today, active, cupsNow }: { store: Store | undefined; today: string; active: boolean; cupsNow?: number }): {
  days: TrendDay[] | null; health: HealthWindow | { status: "loading" };
} {
  const dates = useMemo(() => windowDates(today, TREND_WINDOW_DAYS), [today]);
  const [shown, setShown] = useState(active);
  const [health, setHealth] = useState<{ key: string; window: HealthWindow } | null>(null);
  const [water, setWater] = useState<WaterRead | null>(null);
  const [synced, setSynced] = useState(0);
  if (active && !shown) setShown(true);

  useEffect(() => {
    const bump = () => setSynced((n) => n + 1);
    window.addEventListener(SYNCED_EVENT, bump);
    return () => window.removeEventListener(SYNCED_EVENT, bump);
  }, []);

  const h = currentAccountOrNull();
  const healthKey = `${h?.userId ?? null}|${today}`;
  useEffect(() => {
    if (!shown || !h) return;
    let live = true;
    readHealthWindow(h, dates[0], dates[dates.length - 1])
      .then((window) => { if (live) setHealth({ key: healthKey, window }); })
      .catch(() => { if (live) setHealth({ key: healthKey, window: { status: "unavailable" } }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, healthKey]);

  const waterKey = `${healthKey}|${cupsNow ?? ""}|${synced}`;
  useEffect(() => {
    if (!shown || !h) return;
    let live = true;
    Promise.all([readWaterWindow(h, dates), readWaterGoal(h)])
      .then(([cups, goal]) => { if (live) setWater({ key: waterKey, cups, goal }); })
      .catch(() => { if (live) setWater({ key: waterKey, cups: null, goal: null }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, waterKey]);

  const healthWindow = health?.key === healthKey ? health.window : null;
  const rows = healthWindow?.status === "ok" ? healthWindow.rows : null;
  const waterNow = water?.key.startsWith(`${healthKey}|`) ? water : null;
  const days = useMemo(
    () => (store ? buildTrendDays({ store, today, dates, cups: waterNow?.cups ?? null, waterGoal: waterNow?.goal ?? null, health: rows }) : null),
    [store, today, dates, waterNow, rows],
  );
  return { days, health: healthWindow ?? { status: "loading" } };
}
