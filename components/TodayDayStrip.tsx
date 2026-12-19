"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import TodayMonthCalendar from "@/components/TodayMonthCalendar";
import { useStripStatuses } from "@/components/today/use-strip-statuses";
import { selectionHaptic } from "@/lib/haptics";
import { MONTHS, shiftCalendarDay, WEEKDAYS, weekdayIndex, type DayCompletionStatus } from "@/lib/today/calendar";
import type { TodayLive } from "@/lib/today/resolve-inputs";
import { SPRINGS } from "@/lib/design/motion";
import type { Store } from "@/lib/types";

export { completionFor, mondayFor, shiftCalendarDay, weekCaption } from "@/lib/today/calendar";
export { resolveStripDay } from "@/lib/today/resolve-strip-day";

export type TodayDayStripProps = { date: string; today: string; store: Store; onSelect: (date: string) => void; live?: TodayLive };
const EMPTY_DATES: readonly string[] = [];
const WINDOW_RADIUS = 28;
const KEY_OFFSETS: Record<string, (weekday: number) => number> = {
  ArrowLeft: () => -1, ArrowRight: () => 1, ArrowUp: () => -7, ArrowDown: () => 7,
  Home: (w) => -w, End: (w) => 6 - w, PageUp: () => -7, PageDown: () => 7,
};

function dotColor(status: DayCompletionStatus, selected: boolean) {
  if (status === "all done") return selected ? "var(--color-gauge-carbs-end)" : "var(--color-primary)";
  if (status === "partially done") return "var(--color-gauge-fat)";
  if (status === "missed") return "var(--color-alert)";
  return selected ? "color-mix(in srgb, var(--color-on-olive) 35%, transparent)" : "rgba(0,0,0,0.12)";
}
const statusFor = (day: string, today: string, statuses: ReadonlyMap<string, DayCompletionStatus>): DayCompletionStatus =>
  day > today ? "not due yet" : (statuses.get(day) ?? "unplanned");
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T12:00:00`) - Date.parse(`${b}T12:00:00`)) / 86_400_000);
const fullDateLabel = (date: string) => `${WEEKDAYS[weekdayIndex(date)]}, ${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(-2))}, ${date.slice(0, 4)}`;

function Leaving({ children }: { children: React.ReactNode }) {
  const present = useIsPresent();
  return <div inert={!present} aria-hidden={present ? undefined : true}>{children}</div>;
}

export function weekFlickOffset(distance: number, elapsed: number): number {
  return Math.abs(distance) >= 48 && elapsed > 0 && elapsed <= 350 && Math.abs(distance) / elapsed >= 0.45
    ? (distance < 0 ? 7 : -7) : 0;
}

export function dayAtCentre(element: HTMLElement): string | null {
  const centre = element.scrollLeft + element.clientWidth / 2;
  let best: { date: string; gap: number } | null = null;
  for (const day of element.querySelectorAll<HTMLElement>("[data-date]")) {
    const gap = Math.abs(day.offsetLeft + day.offsetWidth / 2 - centre);
    if (!best || gap < best.gap) best = { date: day.dataset.date ?? "", gap };
  }
  return best?.date || null;
}

function centerDate(element: HTMLDivElement, date: string) {
  const center = element.querySelector<HTMLButtonElement>(`[data-date="${date}"]`);
  element.scrollTo({ left: center ? center.offsetLeft - (element.clientWidth - center.offsetWidth) / 2 : element.scrollLeft, behavior: "instant" });
  return center;
}

export default function TodayDayStrip({ date, today, store, onSelect, live }: TodayDayStripProps) {
  const [anchor, setAnchor] = useState(date);
  const [navigationEpoch, setNavigationEpoch] = useState(0);
  const [monthOpen, setMonthOpen] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const selected = useRef(date);
  const touching = useRef(false);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gesture = useRef<{ x: number; y: number; at: number; date: string } | null>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const lastTap = useRef<{ x: number; y: number; at: number } | null>(null);
  const lastMonthPick = useRef(-Infinity);
  const lastToggle = useRef(-Infinity);
  const focusMonthSelection = useRef(false);
  const suppressClick = useRef(false);
  const focusAfterMove = useRef(false);
  const heading = useRef<HTMLButtonElement>(null);
  const expandedStart = shiftCalendarDay(date, -3);
  const reduceMotion = useReducedMotion();
  const calendarId = useId();
  const windowDates = useMemo(() => Array.from({ length: WINDOW_RADIUS * 2 + 1 }, (_, i) => shiftCalendarDay(anchor, i - WINDOW_RADIUS)), [anchor]);
  const monthDates = useMemo(() => (monthOpen ? Array.from({ length: 28 }, (_, i) => shiftCalendarDay(expandedStart, i + 7)) : EMPTY_DATES), [monthOpen, expandedStart]);
  const orderedDates = useMemo(() => [...new Set([...windowDates, ...monthDates])].sort((a, b) => Math.abs(dayDiff(a, anchor)) - Math.abs(dayDiff(b, anchor))), [windowDates, monthDates, anchor]);
  const statuses = useStripStatuses(store, live, today, orderedDates);

  const emit = (next: string) => { if (next !== selected.current) { selected.current = next; selectionHaptic(); onSelect(next); } };
  const centeredDate = () => (viewport.current ? dayAtCentre(viewport.current) ?? selected.current : selected.current);
  const settle = () => { if (!touching.current) { const next = centeredDate(); emit(next); setAnchor(next); } };
  const scheduleSettle = () => { if (settleTimer.current) clearTimeout(settleTimer.current); settleTimer.current = setTimeout(settle, 180); };
  const closeMonth = () => { setMonthOpen(false); heading.current?.focus({ preventScroll: true }); };
  const toggleMonth = () => {
    const at = Date.now();
    if (at - lastToggle.current < 400) return;
    lastToggle.current = at;
    if (monthOpen) closeMonth(); else setMonthOpen(true);
  };

  useLayoutEffect(() => {
    if (date === selected.current) return;
    selected.current = date;
    if (settleTimer.current) clearTimeout(settleTimer.current);
    gesture.current = null; suppressClick.current = false; touching.current = false;
    setNavigationEpoch((e) => e + 1); setAnchor(date);
  }, [date]);

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const align = () => {
      if (!el || touching.current) return;
      const center = centerDate(el, selected.current);
      if (focusAfterMove.current) { center?.focus({ preventScroll: true }); focusAfterMove.current = false; }
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(el);
    return () => observer.disconnect();
  }, [anchor, navigationEpoch]);

  useEffect(() => () => { if (settleTimer.current) clearTimeout(settleTimer.current); }, []);
  useEffect(() => {
    if (!focusMonthSelection.current || date !== anchor) return;
    focusMonthSelection.current = false;
    viewport.current?.querySelector<HTMLButtonElement>(`[data-date="${date}"]`)?.focus({ preventScroll: true });
  }, [date, anchor]);

  function scrollToDay(next: string, focus = false) {
    const el = viewport.current;
    const target = el?.querySelector<HTMLButtonElement>(`[data-date="${next}"]`);
    if (!el || !target) { focusAfterMove.current = focus; emit(next); setAnchor(next); return; }
    if (focus) target.focus({ preventScroll: true });
    el.scrollTo({
      left: target.offsetLeft - (el.clientWidth - target.offsetWidth) / 2,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }

  return (
    <section aria-label="Choose a day" className="relative min-w-0" onDoubleClick={toggleMonth}
      onTouchStartCapture={(e) => { const t = e.touches[0]; touchStart.current = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null; }}
      onTouchEnd={(e) => {
        const start = touchStart.current; const end = e.changedTouches[0]; touchStart.current = null;
        if (!start || !end || Math.hypot(end.clientX - start.x, end.clientY - start.y) > 8) { lastTap.current = null; return; }
        const prior = lastTap.current; const at = Date.now();
        if (prior && at - prior.at <= 330 && Math.hypot(end.clientX - prior.x, end.clientY - prior.y) <= 24) { lastTap.current = null; toggleMonth(); }
        else lastTap.current = { x: end.clientX, y: end.clientY, at };
      }}
      onTouchCancel={() => { touchStart.current = null; lastTap.current = null; }}>
      <output className="sr-only" aria-live="polite">Selected day: {date}</output>
      <p id="day-strip-help" className="sr-only">Slide to select a day. Swipe quickly to move one week. Use arrow keys for days, Page Up or Page Down for weeks. Double-tap, or activate the date heading, to expand or collapse the calendar.</p>
      <div className="sr-only has-[:focus-visible]:not-sr-only has-[:focus-visible]:flex has-[:focus-visible]:justify-center has-[:focus-visible]:px-4 has-[:focus-visible]:pt-3">
        <button ref={heading} type="button" aria-label={`${fullDateLabel(date)}. ${monthOpen ? "Collapse" : "Expand"} calendar`}
          aria-expanded={monthOpen} aria-controls={monthOpen ? calendarId : undefined}
          onClick={() => (monthOpen ? closeMonth() : setMonthOpen(true))}
          className="tap min-h-11 rounded-full border border-hairline px-4 text-body-sm font-medium text-charcoal focus-visible:outline-2 focus-visible:outline-primary">
          {fullDateLabel(date)}
        </button>
      </div>
      <div className="relative">
        <span aria-hidden="true" data-day-lens="" className="day-lens pointer-events-none absolute left-1/2 top-2 z-0 h-20 w-[max(40px,calc(100%/7-6px))] -translate-x-1/2" />
        <div key={navigationEpoch} ref={viewport} role="group" aria-label="Days" aria-describedby="day-strip-help"
          className="relative z-[1] flex snap-x snap-mandatory select-none overflow-x-auto overscroll-x-contain pt-2 pb-2 [scrollbar-width:none] [-webkit-touch-callout:none] [&::-webkit-scrollbar]:hidden"
          onContextMenu={(e) => e.preventDefault()}
          onTouchStart={(e) => {
            touching.current = true; suppressClick.current = false; const t = e.touches[0];
            gesture.current = { x: t.clientX, y: t.clientY, at: e.timeStamp, date: selected.current };
          }}
          onTouchMove={(e) => { if (gesture.current && Math.abs(e.touches[0].clientX - gesture.current.x) > 8) suppressClick.current = true; }}
          onTouchEnd={(e) => {
            touching.current = false; const start = gesture.current; gesture.current = null; const end = e.changedTouches[0];
            if (start && end && Math.abs(end.clientX - start.x) > Math.abs(end.clientY - start.y)) {
              const offset = weekFlickOffset(end.clientX - start.x, e.timeStamp - start.at);
              if (offset) scrollToDay(shiftCalendarDay(start.date, offset));
            }
            scheduleSettle();
          }}
          onTouchCancel={() => { touching.current = false; gesture.current = null; scheduleSettle(); }}
          onScroll={(e) => { if (e.currentTarget === viewport.current) { emit(centeredDate()); scheduleSettle(); } }}
          onScrollEnd={(e) => { if (e.currentTarget === viewport.current) { if (settleTimer.current) clearTimeout(settleTimer.current); settle(); } }}>
          <div aria-hidden="true" style={{ flex: "0 0 calc(50% - max(22px, 100% / 14))" }} />
          {windowDates.map((day) => {
            const active = day === date;
            const status = statusFor(day, today, statuses);
            const weekday = weekdayIndex(day);
            const isToday = day === today;
            return <button key={day} type="button" data-date={day}
              aria-label={`${WEEKDAYS[weekday]} ${Number(day.slice(-2))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}, ${status}`}
              aria-pressed={active} aria-current={isToday ? "date" : undefined} tabIndex={active ? 0 : -1}
              className="tap flex h-20 shrink-0 basis-[max(44px,100%/7)] snap-center flex-col items-center justify-center gap-1.5"
              onClick={() => { if (!suppressClick.current) scrollToDay(day); suppressClick.current = false; }}
              onKeyDown={(e) => {
                const fn = KEY_OFFSETS[e.key];
                if (fn) { e.preventDefault(); scrollToDay(shiftCalendarDay(day, fn(weekday)), true); }
              }}>
              <span className={`text-[12px] font-medium transition-colors duration-150 ${active ? "text-on-primary" : "text-graphite"}`}>{WEEKDAYS[weekday].slice(0, 3)}</span>
              <span className={`text-[16px] tabular-nums leading-none transition-colors duration-150 ${active ? "font-semibold text-on-primary" : isToday ? "font-semibold text-alert" : "font-normal text-charcoal"}`}>{Number(day.slice(-2))}</span>
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full transition-colors duration-150" style={{ background: dotColor(status, active) }} />
            </button>;
          })}
          <div aria-hidden="true" style={{ flex: "0 0 calc(50% - max(22px, 100% / 14))" }} />
        </div>
      </div>
      <AnimatePresence initial={false}>
        {monthOpen && <motion.div key="month" id={calendarId} className="overflow-hidden"
          initial={reduceMotion ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }}
          exit={reduceMotion ? { opacity: 0, transition: { duration: 0 } } : { height: 0, opacity: 0 }}
          transition={reduceMotion ? { duration: 0 } : { ...SPRINGS.smooth, opacity: { duration: 0.2 } }}>
          <Leaving>
            <TodayMonthCalendar date={date} start={expandedStart} today={today} reducedMotion={reduceMotion ?? false}
              onClose={closeMonth}
              onSelect={(next, at) => { if (at - lastMonthPick.current < 350) return; lastMonthPick.current = at; focusMonthSelection.current = true; emit(next); setAnchor(next); }}
              dayStatus={(day) => { const s = statusFor(day, today, statuses); return { label: s, dot: dotColor(s, false) }; }} />
          </Leaving>
        </motion.div>}
      </AnimatePresence>
    </section>
  );
}
