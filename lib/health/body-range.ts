"use client";
// The range of the lines on Body: which days they cover, what one point stands for, and the read behind a longer line.
import { useEffect, useState } from "react";
import { CHART_WINDOW_DAYS } from "@/lib/body-window";
import { dayLabel } from "@/lib/coach/actions/copy";
import { currentAccountOrNull, isCurrent, type AccountHandle } from "@/lib/device/account";
import { fetchDaily } from "@/lib/health-client";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import type { DailyHealthRow } from "@/lib/health/contract";
import { withPhoneWeights } from "@/lib/health/daily";
import { lastNight, nightMinutes } from "@/lib/health/night";
import { fetchSleep } from "@/lib/health/workouts-client";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { todayIso } from "@/lib/settings/date";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { monthDay } from "@/lib/trends/series";

export type BodyRange = "week" | "month" | "quarter";
/** 90 days is the longest window that the daily read takes (`MAX_DAILY_WINDOW_DAYS`). */
export const RANGE_DAYS: Record<BodyRange, number> = { week: CHART_WINDOW_DAYS, month: 28, quarter: 90 };
export const RANGE_SPAN: Record<BodyRange, string> = { week: "last seven days", month: "last 4 weeks", quarter: "last 3 months" };
export const rangeDates = (to: string, range: BodyRange): string[] => Array.from({ length: RANGE_DAYS[range] }, (_, i) => addDays(to, i + 1 - RANGE_DAYS[range]));

/** One point of a line: a day, or over 3 months the average of a week's days with data. A point with no data has no value, never 0. */
export type LinePoint = { date: string; end: string; value: number | null; known: number; span: number };
export function linePoints(dates: readonly string[], values: readonly (number | null)[], range: BodyRange, round: (n: number) => number = Math.round): LinePoint[] {
  const size = range === "quarter" ? 7 : 1, out: LinePoint[] = [];
  // Counted back from the last day, so only the first week can be short.
  for (let end = dates.length; end > 0; end -= size) {
    const start = Math.max(0, end - size), known = values.slice(start, end).filter((v): v is number => v !== null);
    const mean = known.length ? known.reduce((sum, v) => sum + v, 0) / known.length : null;
    out.unshift({ date: dates[start], end: dates[end - 1], value: mean === null || size === 1 ? mean : round(mean), known: known.length, span: end - start });
  }
  return out;
}
export const pointDate = (p: LinePoint): string => p.span === 1 ? dayLabel(p.date) : `Week of ${monthDay(p.date)}`;
/** What a screen reader reads for a point, in the words of "Your week". */
export const describePoint = (p: LinePoint, format: (v: number) => string): string => `${pointDate(p)} · ${p.value === null ? "no data"
  : p.span === 1 ? format(p.value) : `${format(p.value)} on average · ${p.known} of ${p.span} days`}`;

/** Sleep comes from the nights, as in `useNights`: a daily row can add up two of them. No answer is stored, because the one stored copy of each is the week's. */
async function readDays(h: AccountHandle, to: string, range: BodyRange): Promise<DailyHealthRow[] | null> {
  const from = addDays(to, 1 - RANGE_DAYS[range]);
  const [daily, { value: nights }] = await Promise.all([fetchDaily(h, from, to, { cache: false, body: true }), fetchSleep(h, addDays(from, -1), addDays(to, -1), { cache: false })]);
  return daily.response && nights && daily.response.days.map((d) => ({ ...d, sleep_minutes: nightMinutes(lastNight(nights, d.local_date) ?? undefined) }));
}

/** The chosen range and the days to draw. A longer range is read when it is chosen and again after a sync pass; until it is there, or when it cannot be
 * read, the days that were on the screen stay, and `shown` says which. The choice lasts as long as the screen. */
export function useBodyRange(week: DailyHealthRow[]) {
  const [range, setRange] = useState<BodyRange>("week"), [attempt, setAttempt] = useState(0), [failed, setFailed] = useState(false);
  const [held, setHeld] = useState<{ to: string; range: BodyRange; rows: DailyHealthRow[] } | null>(null);
  const to = week.at(-1)?.local_date ?? todayIso();
  useEffect(() => {
    const owner = currentAccountOrNull();
    if (!owner || range === "week") return;
    let [live, busy, again] = [true, false, false];
    const read = () => {
      if (busy) { again = true; return; }
      busy = true;
      void readDays(owner, to, range).catch(() => null).then((rows) => {
        if (!live || !isCurrent(owner)) return;
        busy = false; setFailed(rows === null); if (rows) setHeld({ to, range, rows });
        if (again) { again = false; read(); }
      });
    };
    read();
    const events = [SYNCED_EVENT, BODY_CHANGED_EVENT]; events.forEach((n) => window.addEventListener(n, read));
    return () => { live = false; events.forEach((n) => window.removeEventListener(n, read)); };
  }, [to, range, attempt]);
  const longer = held && held.to === to && range !== "week" ? held : null;
  const shown = longer && RANGE_DAYS[longer.range] < RANGE_DAYS[range] ? longer.range : longer ? range : "week";
  return {
    range, shown, to, status: shown === range ? "ready" as const : failed ? "failed" as const : "loading" as const,
    days: longer ? withPhoneWeights(longer.rows.slice(-RANGE_DAYS[shown]), loadStore().days, to) : week,
    // The range that failed is still the chosen one: a second tap on it must read again.
    choose: (next: BodyRange) => { setRange(next); setFailed(false); if (failed) setAttempt((n) => n + 1); }, retry: () => { setFailed(false); setAttempt((n) => n + 1); },
  };
}
