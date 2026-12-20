"use client";
import { AnimatePresence, motion, useIsPresent, useReducedMotion, type Transition } from "motion/react";
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import { ChevronIcon } from "@/components/ui/icons";
import { FADES, INSTANT, SPRINGS, SWAP } from "@/lib/design/motion";
import { nextTrapFocus } from "@/lib/dom/sheet-a11y";
import { MONTHS, WEEKDAYS, shiftCalendarDay, weekdayIndex } from "@/lib/today/calendar";

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const INITIALS = ["M", "T", "W", "T", "F", "S", "S"];
const KEY_STEP: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const FOCUSABLE = 'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
const PANEL = {
  enter: (d: number) => ({ x: d * 48, opacity: 0, filter: "blur(4px)" }),
  center: { x: 0, opacity: 1, filter: "blur(0px)" },
  exit: (d: number) => ({ x: d * -48, opacity: 0, filter: "blur(4px)" }),
};
const pad2 = (n: number) => String(n).padStart(2, "0");
export function validIsoDay(value: string | null | undefined): string | null {
  const m = ISO_DAY.exec(value ?? "");
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d, 12);
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d ? value as string : null;
}
export const localIsoToday = (now = new Date()) => `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
export const formatFieldDate = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)} ${iso.slice(0, 4)}`;
const longDate = (iso: string) => `${WEEKDAYS[weekdayIndex(iso)]} ${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const daysInMonth = (m: string) => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0, 12).getDate();
const clampDay = (iso: string, min: string | null, max: string | null) => (min && iso < min ? min : max && iso > max ? max : iso);
const clampMonth = (m: string, min: string | null, max: string | null) =>
  min && m < min.slice(0, 7) ? min.slice(0, 7) : max && m > max.slice(0, 7) ? max.slice(0, 7) : m;
export const shiftMonth = (month: string, offset: number) => {
  const i = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + offset;
  return `${Math.floor(i / 12)}-${pad2((i % 12) + 1)}`;
};
const shiftDayByMonths = (iso: string, offset: number) => {
  const m = shiftMonth(iso.slice(0, 7), offset);
  return `${m}-${pad2(Math.min(Number(iso.slice(8, 10)), daysInMonth(m)))}`;
};
export function monthCells(month: string): (string | null)[] {
  const lead = weekdayIndex(`${month}-01`), count = daysInMonth(month);
  return Array.from({ length: 42 }, (_, i) => { const d = i - lead + 1; return d >= 1 && d <= count ? `${month}-${pad2(d)}` : null; });
}

export default function DatePickerSheet({ title, value, min = null, max = null, allowClear = false, today: todayProp, onCommit, onClose }: {
  title: string; value: string | null; min?: string | null; max?: string | null;
  allowClear?: boolean; today?: string; onCommit(value: string | null): void; onClose(): void;
}) {
  const present = useIsPresent(), reduce = useReducedMotion(), id = useId();
  const [today] = useState(() => todayProp ?? localIsoToday());
  const lower = validIsoDay(min), upper = validIsoDay(max);
  const [draft, setDraft] = useState<string | null>(() => validIsoDay(value));
  const [focusDay, setFocusDay] = useState(() => clampDay(draft ?? today, lower, upper));
  const [month, setMonth] = useState(() => focusDay.slice(0, 7));
  const [direction, setDirection] = useState(0), [view, setView] = useState<"days" | "months">("days");
  const root = useRef<HTMLDivElement>(null), pendingFocus = useRef(false);

  const outOfRange = (d: string) => (lower !== null && d < lower) || (upper !== null && d > upper);
  const monthOut = (m: string) => (lower !== null && `${m}-${daysInMonth(m)}` < lower) || (upper !== null && `${m}-01` > upper);
  const cells = monthCells(month);
  const tabDay = focusDay.slice(0, 7) === month && !outOfRange(focusDay) ? focusDay
    : cells.find((d): d is string => d !== null && !outOfRange(d)) ?? null;
  const showMonth = (next: string) => { if (next !== month) { setDirection(next > month ? 1 : -1); setMonth(next); } };
  const commit = (next: string | null) => { onCommit(next); onClose(); };

  useEffect(() => {
    const f = requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>('[data-date][tabindex="0"]')?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(f);
  }, []);
  useEffect(() => {
    if (!pendingFocus.current) return; pendingFocus.current = false;
    root.current?.querySelector<HTMLButtonElement>(`[data-month="${month}"] [data-date="${focusDay}"]`)?.focus();
  }, [focusDay, month]);

  const onGridKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-date]")?.dataset.date;
    if (!t) return;
    const step = KEY_STEP[e.key];
    const next = step !== undefined ? shiftCalendarDay(t, step)
      : e.key === "PageUp" ? shiftDayByMonths(t, e.shiftKey ? -12 : -1)
      : e.key === "PageDown" ? shiftDayByMonths(t, e.shiftKey ? 12 : 1)
      : e.key === "Home" ? shiftCalendarDay(t, -weekdayIndex(t))
      : e.key === "End" ? shiftCalendarDay(t, 6 - weekdayIndex(t)) : null;
    if (next === null) return;
    e.preventDefault(); const day = clampDay(next, lower, upper);
    setFocusDay(day); showMonth(day.slice(0, 7)); pendingFocus.current = true;
  };
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" && e.key !== "Tab") return;
    e.stopPropagation(); e.nativeEvent.stopImmediatePropagation();
    if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
    const surface = root.current?.querySelector<HTMLElement>(".sheet-surface");
    const focusable = Array.from(surface?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter((el) => !el.closest("[inert]"));
    const next = nextTrapFocus(focusable, document.activeElement as HTMLElement | null, e.shiftKey);
    if (next) { e.preventDefault(); next.focus(); }
  };

  const clearable = allowClear && validIsoDay(value) !== null, year = month.slice(0, 4);
  const step = view === "days" ? 1 : 12, prev = shiftMonth(month, -step), next = shiftMonth(month, step);
  const canBack = view === "days" ? !monthOut(prev) : !monthOut(`${Number(year) - 1}-12`);
  const canFwd = view === "days" ? !monthOut(next) : !monthOut(`${Number(year) + 1}-01`);
  const titleText = `${MONTHS[Number(month.slice(5, 7)) - 1]} ${year}`;
  const heading = view === "days" ? titleText : year;
  const slide: Transition = reduce ? INSTANT : { x: SPRINGS.smooth, opacity: FADES.base, filter: FADES.base };
  const swap: Transition = reduce ? INSTANT : { ...SPRINGS.smooth, opacity: FADES.base, filter: FADES.base };
  const navBtn = "tap flex size-11 shrink-0 items-center justify-center rounded-full text-charcoal disabled:opacity-40";
  const lens = (layoutId: string, inset: string) => <motion.span aria-hidden="true" layoutId={layoutId}
    className={`day-lens absolute ${inset} inset-y-0`} transition={reduce ? INSTANT : SPRINGS.snappy} />;

  return <div ref={root} inert={!present} aria-hidden={present ? undefined : true} onKeyDown={onKeyDown}>
    <Sheet title={title} subtitle={draft ? longDate(draft) : "No date chosen"} onClose={onClose}
      footer={<div className="flex gap-2">
        {clearable && <Button variant="quiet" size="lg" className="flex-1" onClick={() => commit(null)}>Clear</Button>}
        <Button variant="primary" size="lg" className={clearable ? "flex-[2]" : "w-full"} disabled={draft === null}
          onClick={() => commit(draft)}>Done</Button>
      </div>}>
      <div className="flex min-w-0 flex-col gap-2 pb-1">
        <div className="flex min-w-0 items-center justify-between gap-1">
          <button type="button" aria-label={view === "days" ? "Previous month" : "Previous year"} disabled={!canBack}
            onClick={() => showMonth(view === "days" ? prev : clampMonth(prev, lower, upper))} className={navBtn}>
            <span className="flex rotate-90"><ChevronIcon size={18} /></span></button>
          <button type="button" id={`${id}-title`} aria-expanded={view === "months"}
            aria-label={view === "days" ? `${titleText}, choose month and year` : `${heading}, back to days`}
            onClick={() => setView(view === "days" ? "months" : "days")}
            className="tap relative flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 overflow-hidden rounded-full px-2">
            <AnimatePresence initial={false} mode="popLayout" custom={direction}>
              <motion.span key={heading} aria-live="polite"
                className="font-display truncate text-[20px] font-normal leading-[26px] tracking-[-0.01em] text-charcoal"
                initial={{ opacity: 0, y: direction >= 0 ? 8 : -8 }} animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: direction >= 0 ? -8 : 8 }} transition={reduce ? INSTANT : { y: SPRINGS.snappy, opacity: FADES.quick }}>
                {heading}</motion.span>
            </AnimatePresence>
            <motion.span aria-hidden="true" className="flex text-muted" animate={{ rotate: view === "months" ? 180 : 0 }}
              transition={reduce ? INSTANT : SPRINGS.snappy}><ChevronIcon size={18} /></motion.span>
          </button>
          <button type="button" aria-label={view === "days" ? "Next month" : "Next year"} disabled={!canFwd}
            onClick={() => showMonth(view === "days" ? next : clampMonth(next, lower, upper))} className={navBtn}>
            <span className="flex -rotate-90"><ChevronIcon size={18} /></span></button>
        </div>
        <div className="relative h-[284px] min-w-0 overflow-hidden"><AnimatePresence initial={false}>
          {view === "days" ? <motion.div key="days" className="absolute inset-0" variants={SWAP} initial="hidden" animate="shown" exit="hidden" transition={swap}>
            <div role="grid" aria-labelledby={`${id}-title`} onKeyDown={onGridKey} className="flex flex-col">
              <div role="row" className="grid grid-cols-7 pb-1">
                {INITIALS.map((l, i) => <span key={i} role="columnheader" aria-label={WEEKDAYS[i]}
                  className="text-center text-[12px] font-medium leading-5 tracking-[0.08em] text-muted">{l}</span>)}
              </div>
              <div className="relative h-[264px]"><AnimatePresence initial={false} custom={direction}>
                <motion.div key={month} data-month={month} role="rowgroup" custom={direction} variants={PANEL} initial="enter"
                  animate="center" exit="exit" transition={slide} inert={!present} aria-hidden={present ? undefined : true}
                  className="absolute inset-0 flex flex-col">
                  {Array.from({ length: 6 }, (_, w) => <div key={w} role="row" className="grid h-11 grid-cols-7">
                    {cells.slice(w * 7, w * 7 + 7).map((day, c) => {
                      if (!day) return <span key={c} role="gridcell" aria-hidden="true" />;
                      const selected = day === draft, isToday = day === today;
                      return <span key={day} role="gridcell" aria-selected={selected} className="flex">
                        <button type="button" data-date={day} aria-label={`${longDate(day)}${isToday ? ", today" : ""}`}
                          aria-current={isToday ? "date" : undefined} aria-pressed={selected} tabIndex={day === tabDay ? 0 : -1}
                          disabled={outOfRange(day)} onClick={() => { setDraft(day); setFocusDay(day); }}
                          className="tap relative flex h-11 min-w-11 flex-1 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40">
                          {selected && lens(`${id}-lens-${month}`, "inset-x-1")}
                          <span className={`relative text-[16px] tabular-nums leading-none transition-colors duration-150 ${
                            selected ? "font-semibold text-on-primary" : isToday ? "font-semibold text-alert" : "text-charcoal"}`}>
                            {Number(day.slice(8, 10))}</span>
                        </button>
                      </span>;
                    })}
                  </div>)}
                </motion.div>
              </AnimatePresence></div>
            </div>
          </motion.div> : <motion.div key="months" className="absolute inset-0" variants={SWAP} initial="hidden" animate="shown" exit="hidden" transition={swap}>
            <div role="group" aria-label={`Months of ${year}`} className="grid h-full grid-cols-3 content-center gap-y-3 px-1">
              {MONTHS.map((name, i) => {
                const m = `${year}-${pad2(i + 1)}`, selected = m === month;
                return <button key={m} type="button" aria-label={`${name} ${year}`} aria-pressed={selected} disabled={monthOut(m)}
                  onClick={() => { showMonth(m); if (focusDay.slice(0, 7) !== m) setFocusDay(clampDay(`${m}-01`, lower, upper)); setView("days"); }}
                  className="tap relative flex h-11 items-center justify-center rounded-full disabled:cursor-not-allowed disabled:opacity-40">
                  {selected && lens(`${id}-month-lens`, "inset-x-2")}
                  <span className={`relative text-[16px] leading-none ${selected ? "font-semibold text-on-primary" : "text-charcoal"}`}>
                    {name.slice(0, 3)}</span>
                </button>;
              })}
            </div>
          </motion.div>}
        </AnimatePresence></div>
      </div>
    </Sheet>
  </div>;
}
