"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ServingsStepper from "@/components/cook/ServingsStepper";
import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import { lockBodyScroll } from "@/lib/dom/scroll-lock";
import { FOCUSABLE_SELECTOR, isSheetCloseKey, keyBelongsTo, nextTrapFocus } from "@/lib/dom/sheet-a11y";
import { useWakeLock } from "@/lib/hooks/useWakeLock";
import type { CookLine } from "@/lib/recipes/adapt";
import { displayAmount } from "@/lib/recipes/preview-display";
import { stepTimers, timeLeft, timerLabel, type StepTimer } from "@/lib/recipes/step-timers";
import { CARD_AMOUNT, CARD_BODY } from "@/lib/design/meal-type";

export type CookStep = { seq: number; text: string };
export const STEP_AMOUNTS_NOTE = "Use the amounts on the Ingredients page: the steps may describe the whole recipe.";
export const SCREEN_MAY_LOCK = "Your screen may lock while you cook.";
type Line = CookLine & { swappedFrom?: string };

function useTimers() {
  const [ends, setEnds] = useState<Record<string, number>>({}), [now, setNow] = useState(() => Date.now());
  const running = Object.values(ends).some((end) => end > now);
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [running]);
  return {
    now, ends,
    start: (key: string, min: number) => {
      const at = Date.now(); setNow(at); setEnds((c) => ({ ...c, [key]: at + min * 60_000 }));
    },
  };
}
type LockState = { shown?: number; pending?: number; failed?: number };
function useLockTimer() {
  const [state, setState] = useState<LockState>({});
  useEffect(() => {
    const target = state.pending;
    if (target === undefined) return;
    const finish = (ok: boolean) => setState((s) => ({ ...s, pending: undefined, [ok ? "shown" : "failed"]: target }));
    const receive = (e: Event) => {
      const detail = (e as CustomEvent<{ end: number; ok: boolean }>).detail;
      if (detail?.end === target) finish(detail.ok);
    };
    window.addEventListener("jados:cook-timer", receive);
    const timeout = window.setTimeout(() => finish(false), 5000);
    return () => { window.clearTimeout(timeout); window.removeEventListener("jados:cook-timer", receive); };
  }, [state.pending]);
  return {
    ...state,
    toggle(end: number, step: number, total: number) {
      if (state.shown === end) { window.jadasNative?.hideCookTimer?.(); setState({ shown: undefined }); }
      else { setState((s) => ({ ...s, failed: undefined, pending: end })); window.jadasNative?.showCookTimer?.(end, step, total); }
    },
  };
}
function TimerRow({ timer, end, now, onStart, step, total, mirror }: {
  mirror: ReturnType<typeof useLockTimer>; step: number; total: number; timer: StepTimer;
  end: number | undefined; now: number; onStart: () => void;
}) {
  if (end === undefined) return <div className="flex flex-wrap items-center gap-2">
    <Button variant="secondary" onClick={onStart}>{timerLabel(timer)}</Button>
    {timer.range && <span className="text-tiny text-muted">The step says {timer.phrase}.</span>}
  </div>;
  const left = end - now;
  return <>
    <p role="status" className="m-0 flex min-h-11 items-center text-body font-medium tabular-nums">
      {left > 0 ? `${timeLeft(left)} left` : `Timer done: ${timer.phrase}`}</p>
    {left > 0 && window.jadasNative?.showCookTimer && <div className="flex flex-col gap-2">
      <Button variant="secondary" disabled={mirror.pending !== undefined} onClick={() => mirror.toggle(end, step, total)}>
        {mirror.shown === end ? "Hide from Lock Screen" : "Show timer on Lock Screen"}</Button>
      {mirror.failed === end && <p role="status">Live Activity unavailable. The timer is still running here.</p>}
    </div>}
  </>;
}
/** Full-screen cook dialog with ingredients, step paging, timers, wake lock, and focus trap. */
export default function CookMode({ title, lines, steps, note, servings, onExit }: {
  title: string; lines: readonly Line[]; steps: readonly CookStep[]; note?: string | null; onExit: () => void;
  servings?: { value: number; onChange: (next: number) => void };
}) {
  const rootRef = useRef<HTMLDivElement>(null), onExitRef = useRef(onExit);
  const [page, setPage] = useState(0), wake = useWakeLock(), timers = useTimers(), mirror = useLockTimer();
  const ordered = [...steps].sort((a, b) => a.seq - b.seq);
  useLayoutEffect(() => { onExitRef.current = onExit; }, [onExit]);
  useEffect(() => lockBodyScroll(document.body), []);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const ae = document.activeElement, opener = ae instanceof HTMLElement && ae !== document.body ? ae : null;
    root.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (!keyBelongsTo(event.target, root)) return;
      if (isSheetCloseKey(event.key)) { event.stopImmediatePropagation(); onExitRef.current(); return; }
      if (event.key !== "Tab") return;
      event.stopImmediatePropagation();
      const raw = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      const cur = document.activeElement as HTMLElement | null;
      const next = nextTrapFocus(raw.filter((el) => !el.hasAttribute("disabled")), cur, event.shiftKey);
      if (next) { event.preventDefault(); next.focus(); }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      if (opener?.isConnected && (root.contains(document.activeElement) || document.activeElement === document.body)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);
  const swapped = lines.filter((l) => l.swappedFrom), step = page > 0 ? ordered[page - 1] : null;
  return createPortal(<div ref={rootRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Cook mode"
    className="fixed inset-0 z-[60] overflow-y-auto overscroll-contain bg-paper text-charcoal outline-none">
    <div className="mx-auto flex min-h-full w-full max-w-xl flex-col gap-4 px-4 pb-16 pt-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0"><h2 className="m-0 text-title font-semibold">Cook</h2>
          <p className="m-0 text-tiny text-muted">{title}</p></div>
        <Button variant="secondary" onClick={onExit}>Close</Button>
      </header>
      {(wake === "unsupported" || wake === "off") && <p className="m-0 text-tiny text-muted">{SCREEN_MAY_LOCK}</p>}
      <AutoHeight>
        {step === null ? <section aria-label="Ingredients" className="flex flex-col gap-2">
          <h3 className="m-0 text-overline uppercase text-muted">Ingredients</h3>
          {servings && <ServingsStepper {...servings} />}
          {note && <p className="m-0 text-caption text-graphite">{note}</p>}
          <ul className="m-0 flex list-none flex-col p-0">{lines.map((line) =>
            <li key={line.seq}
              className="flex min-h-11 items-center justify-between gap-3 border-b border-hairline last:border-transparent">
              <span className="flex min-w-0 flex-col"><span className={CARD_BODY}>{line.name}</span>
                {line.swappedFrom && <span className="text-tiny text-muted">Swapped for {line.swappedFrom}</span>}</span>
              <span className={`shrink-0 text-right ${CARD_AMOUNT}`}>{displayAmount(line.quantity, 2)} {line.unit}</span>
            </li>)}</ul>
        </section> : <section aria-label={`Step ${page} of ${ordered.length}`} className="flex flex-col gap-3">
          <p className="m-0 text-overline uppercase text-muted">Step {page} of {ordered.length}</p>
          <p className="m-0 text-subheading">{step.text}</p>
          <div className="flex flex-col gap-0.5 text-tiny text-muted">
            {swapped.map((l) => <p key={l.seq} className="m-0">Use {l.name} where a step says {l.swappedFrom}.</p>)}
            <p className="m-0">{STEP_AMOUNTS_NOTE}</p>
          </div>
          {stepTimers(step.text).map((timer, i) => <TimerRow key={`${step.seq}:${i}`} mirror={mirror} step={page}
            total={ordered.length} timer={timer} end={timers.ends[`${step.seq}:${i}`]} now={timers.now}
            onStart={() => timers.start(`${step.seq}:${i}`, timer.minutes)} />)}
        </section>}
      </AutoHeight>
      <nav aria-label="Cook steps" className="mt-auto flex items-center justify-between gap-3 pt-2">
        <Button variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Back</Button>
        {page < ordered.length
          ? <Button variant="primary" onClick={() => setPage(page + 1)}>{page === 0 ? "Start cooking" : "Next"}</Button>
          : <Button variant="primary" onClick={onExit}>Done</Button>}
      </nav>
    </div>
  </div>, document.body);
}
