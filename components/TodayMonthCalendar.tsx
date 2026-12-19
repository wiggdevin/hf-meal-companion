"use client";

import { useRef } from "react";
import { motion } from "motion/react";
import { MONTHS, WEEKDAYS, shiftCalendarDay, weekdayIndex } from "@/lib/today/calendar";
import { SPRINGS } from "@/lib/design/motion";

export type TodayMonthCalendarProps = {
  date: string; start: string; today: string;
  onSelect(date: string, at: number): void; onClose(): void;
  dayStatus(date: string): { label: string; dot: string }; reducedMotion?: boolean;
};

const INITIALS = ["M", "T", "W", "T", "F", "S", "S"];
const OFFSETS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

export default function TodayMonthCalendar({ date, start, today, onSelect, onClose, dayStatus, reducedMotion = false }: TodayMonthCalendarProps) {
  const grid = useRef<HTMLDivElement>(null);
  const days = Array.from({ length: 28 }, (_, i) => shiftCalendarDay(start, i + 7));
  return (
    <div data-month-calendar role="group" aria-label="Following four weeks"
      className={`overflow-x-auto overscroll-x-contain px-1 pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${reducedMotion ? "" : "today-month-enter"}`}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <div className="min-w-[308px] border-t border-hairline pt-2">
        <div aria-hidden="true" className="grid grid-cols-7 pb-1">
          {INITIALS.map((l, i) => <span key={i} className="text-center text-[12px] font-medium tracking-[0.08em] text-muted">{l}</span>)}
        </div>
        <div ref={grid} className="grid grid-cols-7">
          {days.map((day) => {
            const weekday = weekdayIndex(day);
            const status = dayStatus(day);
            const active = day === date;
            return <button key={day} type="button" data-date={day}
              aria-label={`${WEEKDAYS[weekday]} ${Number(day.slice(-2))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}, ${status.label}`}
              aria-pressed={active} aria-current={day === today ? "date" : undefined} tabIndex={day === days[0] ? 0 : -1}
              onClick={(e) => onSelect(day, e.timeStamp)}
              onKeyDown={(e) => {
                const offset = OFFSETS[e.key];
                if (offset !== undefined) { e.preventDefault(); grid.current?.querySelector<HTMLButtonElement>(`[data-date="${shiftCalendarDay(day, offset)}"]`)?.focus(); }
              }}
              className="tap relative flex h-14 min-w-11 flex-col items-center justify-center gap-1 rounded-full focus-visible:outline-2 focus-visible:outline-primary">
              {active && <motion.span aria-hidden="true" layoutId="month-lens" className="day-lens absolute inset-x-1 inset-y-0.5" transition={reducedMotion ? { duration: 0 } : SPRINGS.snappy} />}
              <span className="sr-only">{WEEKDAYS[weekday].slice(0, 3)}</span>
              {day.endsWith("-01") && <span aria-hidden="true" className={`absolute top-0.5 text-[12px] font-semibold leading-none ${active ? "text-on-primary" : "text-primary"}`}>{MONTHS[Number(day.slice(5, 7)) - 1].slice(0, 3)}</span>}
              <span className={`relative text-[16px] tabular-nums leading-none transition-colors duration-150 ${active ? "font-semibold text-on-primary" : day === today ? "font-semibold text-alert" : "text-charcoal"}`}>{Number(day.slice(-2))}</span>
              <span aria-hidden="true" className="relative h-1.5 w-1.5 rounded-full" style={{ background: status.dot }} />
            </button>;
          })}
        </div>
      </div>
    </div>
  );
}
