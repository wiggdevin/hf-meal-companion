"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatTime } from "@/components/SlotCard";
import { POPOVER_GUTTER } from "@/lib/dom/popover-place";
import { useModalTurn } from "@/lib/dom/one-modal";
import { nextTrapFocus } from "@/lib/dom/sheet-a11y";
import { usePopoverPlacement } from "@/lib/dom/use-popover-placement";
import { quarterHours } from "@/lib/today/presentation";
import Button from "@/components/ui/Button";
import CloseButton from "@/components/ui/CloseButton";

type TimeWheelSheetProps = { value: string; onChange(value: string): void; onClose(): void };

const HOURS = quarterHours();
const ROW_PX = 44;
const FOCUSABLE = 'button:not([disabled]), input, [tabindex="0"]';
const WHEEL_KEYS: Record<string, (draft: string) => string> = {
  ArrowDown: (d) => stepQuarter(d, 1), ArrowUp: (d) => stepQuarter(d, -1),
  PageDown: (d) => stepQuarter(d, 4), PageUp: (d) => stepQuarter(d, -4),
  Home: () => HOURS[0], End: () => HOURS[HOURS.length - 1],
};

function minutesOf(value: string): number | null {
  const m = /^(\d{1,2}):?(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [hours, minutes] = [Number(m[1]), Number(m[2])];
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null;
}

export function normalizeTime(value: string): string | null {
  const min = minutesOf(value);
  return min === null ? null : `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

export function nearestQuarter(value: string): string | null {
  const min = minutesOf(value);
  return min === null ? null : HOURS[Math.min(HOURS.length - 1, Math.round(min / 15))];
}

export function stepQuarter(value: string, steps: number): string {
  const index = HOURS.indexOf(nearestQuarter(value) ?? "12:00");
  return HOURS[(((index + steps) % HOURS.length) + HOURS.length) % HOURS.length];
}

export default function TimeWheelSheet({ value, onChange, onClose }: TimeWheelSheetProps) {
  const [draft, setDraft] = useState(() => nearestQuarter(value) ?? "12:00");
  const [typed, setTyped] = useState(() => nearestQuarter(value) ?? value);
  const [typedError, setTypedError] = useState(false);
  const titleId = useId(), optionId = useId(), fieldId = useId();
  const dialog = useRef<HTMLDivElement>(null), wheel = useRef<HTMLDivElement>(null), card = useRef<HTMLDivElement>(null);
  const { placement } = usePopoverPlacement(dialog, card);
  useModalTurn(true);
  const index = HOURS.indexOf(draft);
  const choose = (next: string) => { setDraft(next); setTyped(next); setTypedError(false); };
  const commitTyped = () => { const next = nearestQuarter(typed); if (next === null) setTypedError(true); else choose(next); };

  useEffect(() => {
    const el = wheel.current;
    if (el && Math.round(el.scrollTop / ROW_PX) !== index) el.scrollTop = index * ROW_PX;
  }, [index]);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    wheel.current?.focus({ preventScroll: true });
    return () => prev?.focus?.({ preventScroll: true });
  }, []);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} className="sheet-popover-root fixed inset-0 z-[70] min-w-0 w-full max-w-full"
      onKeyDown={(e) => {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
        else if (e.key === "Tab") {
          e.stopPropagation();
          const next = nextTrapFocus(Array.from(dialog.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []), document.activeElement as HTMLElement | null, e.shiftKey);
          if (next) { e.preventDefault(); next.focus(); }
        }
      }}>
      <button type="button" tabIndex={-1} aria-label="Close time picker" onClick={onClose} className="sheet-scrim-in sheet-popover-scrim absolute inset-0" />
      <div ref={card} className="time-sheet-surface popover-pop absolute flex min-w-0 max-w-full flex-col gap-3 overflow-y-auto px-4 pb-5 pt-4"
        style={{
          top: placement?.top ?? POPOVER_GUTTER, left: placement?.left ?? POPOVER_GUTTER,
          width: placement?.width ?? `calc(100% - ${POPOVER_GUTTER * 2}px)`, maxHeight: placement?.maxHeight,
          transformOrigin: placement ? `${placement.originX}px ${placement.originY}px` : "50% 50%",
        }}>
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="m-0 text-heading-sm font-medium text-charcoal">Meal time</h2>
          <CloseButton onClick={onClose} />
        </div>
        <label htmlFor={fieldId} className="text-tiny text-muted">Type a time</label>
        <div className="-mt-2 flex min-w-0 items-center gap-2">
          <Button variant="tertiary" shape="circle" aria-label="15 minutes earlier" className="text-[20px] leading-none" onClick={() => choose(stepQuarter(draft, -1))}>−</Button>
          <input id={fieldId} type="text" inputMode="numeric" autoComplete="off" placeholder="HH:MM" value={typed} aria-invalid={typedError || undefined}
            onChange={(e) => { setTyped(e.target.value); setTypedError(false); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitTyped(); } }}
            onBlur={() => { if (typed !== draft) commitTyped(); }}
            className="well h-11 min-w-0 flex-1 px-4 text-center text-body-sm tabular-nums" />
          <Button variant="tertiary" shape="circle" aria-label="15 minutes later" className="text-[20px] leading-none" onClick={() => choose(stepQuarter(draft, 1))}>+</Button>
        </div>
        {typedError && <p role="alert" className="m-0 text-tiny text-alert">Type a time like 07:30.</p>}
        <div className="relative">
          <div aria-hidden="true" className="time-wheel-band pointer-events-none absolute inset-x-0 top-[88px] h-11" />
          <div ref={wheel} role="listbox" aria-label="Quarter hours" tabIndex={0} aria-activedescendant={`${optionId}-${index}`}
            className="time-wheel relative h-[220px] snap-y snap-mandatory overflow-y-auto overscroll-contain py-[88px] [scrollbar-width:none] focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-scrollbar]:hidden"
            onScroll={(e) => { const next = HOURS[Math.max(0, Math.min(HOURS.length - 1, Math.round(e.currentTarget.scrollTop / ROW_PX)))]; if (next !== draft) choose(next); }}
            onKeyDown={(e) => { const fn = WHEEL_KEYS[e.key]; if (fn) { e.preventDefault(); choose(fn(draft)); } }}>
            {HOURS.map((hour, row) => (
              <div key={hour} id={`${optionId}-${row}`} role="option" data-value={hour} aria-selected={hour === draft} onClick={() => choose(hour)}
                className={`flex h-11 cursor-pointer snap-center items-center justify-center text-body-sm tabular-nums ${hour === draft ? "font-medium text-charcoal" : "text-muted"}`}>
                {formatTime(hour)}
              </div>
            ))}
          </div>
        </div>
        <Button variant="primary" size="lg" block onClick={() => { onChange(draft); onClose(); }}>Done</Button>
      </div>
    </div>,
    document.body,
  );
}
