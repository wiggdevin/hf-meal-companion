"use client";
/**
 * Cook mode (Phase 20 2a R5, D10): a full-screen dialog like Shop mode. The ingredients come first,
 * then one step per page with Back and Next. A step that names a time ("8 minutes", "5 to 7
 * minutes", "1 hour") offers a timer for it; a range starts its lower bound. Timers run while the
 * dialog is open, from an end time, so a page change never stops one. The screen is kept on where
 * the browser allows it, and a line says when it may lock (no wake lock, a refused one or a lost
 * one). Each step page repeats the swaps and that the amounts are the Ingredients page's: authored
 * steps name the original ingredients and the whole recipe. Focus stays inside, as in a Sheet
 * (`lib/dom/sheet-a11y.ts`); Escape or Close leaves and focus returns to what opened it.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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

/** Timers by `${step seq}:${index}`: the instant each ends. */
function useTimers() {
  const [ends, setEnds] = useState<Record<string, number>>({});
  const [now, setNow] = useState(() => Date.now());
  const running = Object.values(ends).some((end) => end > now);
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [running]);
  return {
    now,
    end: (key: string) => ends[key],
    start: (key: string, minutes: number) => {
      const at = Date.now();
      setNow(at);
      setEnds((current) => ({ ...current, [key]: at + minutes * 60_000 }));
    },
  };
}

function TimerRow({ timer, end, now, onStart, step, total, mirror }: { mirror: ReturnType<typeof useLockTimer>; step: number; total: number; timer: StepTimer; end: number | undefined; now: number; onStart: () => void }) {
  if (end === undefined) {
    return <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" onClick={onStart}>{timerLabel(timer)}</Button>
      {timer.range && <span className="text-tiny text-muted">The step says {timer.phrase}.</span>}
    </div>;
  }
  const left = end - now;
  return <><p role="status" className="m-0 flex min-h-11 items-center text-body font-medium tabular-nums">
    {left > 0 ? `${timeLeft(left)} left` : `Timer done: ${timer.phrase}`}</p>
    {left > 0 && typeof window !== "undefined" && window.jadasNative?.showCookTimer &&
      <div className="flex flex-col gap-2">
        <Button variant="secondary" disabled={mirror.pending} onClick={() => mirror.toggle(end, step, total)}>
          {mirror.shown === end ? "Hide from Lock Screen" : "Show timer on Lock Screen"}
        </Button>
        {mirror.failed === end && <p role="status">Live Activity unavailable. The timer is still running here.</p>}
      </div>}</>;
}

/** One activity per phone. Keep its state when moving between steps. */
function useLockTimer() {
  const [shown, setShown] = useState<number>();
  const [pending, setPending] = useState<number>();
  const [failed, setFailed] = useState<number>();
  useEffect(() => {
    if (pending === undefined) return;
    function finish(ok: boolean) {
      setPending(undefined);
      if (ok) setShown(pending);
      else setFailed(pending);
    }
    const receive = (event: Event) => {
      const result = (event as CustomEvent<{ end: number; ok: boolean }>).detail;
      if (result?.end === pending) finish(result.ok);
    };
    window.addEventListener("jados:cook-timer", receive);
    const timeout = window.setTimeout(() => finish(false), 5000);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("jados:cook-timer", receive);
    };
  }, [pending]);
  return { shown, failed, pending: pending !== undefined, toggle(end: number, step: number, total: number) {
    setFailed(undefined);
    if (shown === end) {
      window.jadasNative?.hideCookTimer?.();
      setShown(undefined);
    } else {
      setPending(end);
      window.jadasNative?.showCookTimer?.(end, step, total);
    }
  } };
}

export default function CookMode({ title, lines, steps, note, onExit }: {
  title: string; lines: readonly Line[]; steps: readonly CookStep[];
  /** A line above the ingredients, e.g. why the amounts are one serving. */
  note?: string | null;
  onExit: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const wake = useWakeLock();
  const timers = useTimers();
  const mirror = useLockTimer();
  const ordered = [...steps].sort((a, b) => a.seq - b.seq);
  const onExitRef = useRef(onExit);
  useLayoutEffect(() => { onExitRef.current = onExit; }, [onExit]);
  useEffect(() => lockBodyScroll(document.body), []);
  // As Sheet: focus moves in, Tab and Shift+Tab stay inside, Escape leaves, and on close focus goes
  // back to what opened Cook. A layout effect, so its cleanup runs while the dialog still holds focus.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement : null;
    root.focus({ preventScroll: true });
    const focusable = () => Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
      .filter((element) => !element.hasAttribute("disabled"));
    // Capture phase: Cook can open over a Sheet (Plan's recipe results), whose own document
    // listener would otherwise close it too on Escape and pull Tab into it. Cook's keys stop here.
    function onKeyDown(event: KeyboardEvent) {
      if (!keyBelongsTo(event.target, root)) return;
      if (isSheetCloseKey(event.key)) {
        event.stopImmediatePropagation();
        onExitRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      event.stopImmediatePropagation();
      const next = nextTrapFocus(focusable(), document.activeElement as HTMLElement | null, event.shiftKey);
      if (next) { event.preventDefault(); next.focus(); }
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      if (opener?.isConnected && (root.contains(document.activeElement) || document.activeElement === document.body)) {
        opener.focus({ preventScroll: true });
      }
    };
  }, []);
  const swapped = lines.filter((line) => line.swappedFrom);
  const step = page > 0 ? ordered[page - 1] : null;

  return createPortal(<div ref={rootRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Cook mode"
    className="fixed inset-0 z-[60] overflow-y-auto overscroll-contain bg-paper text-charcoal outline-none">
    <div className="mx-auto flex min-h-full w-full max-w-xl flex-col gap-4 px-4 pb-16 pt-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="m-0 text-title font-semibold">Cook</h2>
          <p className="m-0 text-tiny text-muted">{title}</p>
        </div>
        <Button variant="secondary" onClick={onExit}>Close</Button>
      </header>
      {(wake === "unsupported" || wake === "off") && <p className="m-0 text-tiny text-muted">{SCREEN_MAY_LOCK}</p>}
      <AutoHeight>
        {step === null ? <section aria-label="Ingredients" className="flex flex-col gap-2">
          <h3 className="m-0 text-overline uppercase text-muted">Ingredients</h3>
          {note && <p className="m-0 text-caption text-graphite">{note}</p>}
          <ul className="m-0 flex list-none flex-col p-0">{lines.map((line) =>
            <li key={line.seq} className="flex min-h-11 items-center justify-between gap-3 border-b border-hairline last:border-transparent">
              <span className="flex min-w-0 flex-col">
                <span className={CARD_BODY}>{line.name}</span>
                {line.swappedFrom && <span className="text-tiny text-muted">Swapped for {line.swappedFrom}</span>}
              </span>
              <span className={`shrink-0 text-right ${CARD_AMOUNT}`}>{displayAmount(line.quantity, 2)} {line.unit}</span>
            </li>)}</ul>
        </section> : <section aria-label={`Step ${page} of ${ordered.length}`} className="flex flex-col gap-3">
          <p className="m-0 text-overline uppercase text-muted">Step {page} of {ordered.length}</p>
          <p className="m-0 text-subheading">{step.text}</p>
          <div className="flex flex-col gap-0.5 text-tiny text-muted">
            {swapped.map((line) => <p key={line.seq} className="m-0">Use {line.name} where a step says {line.swappedFrom}.</p>)}
            <p className="m-0">{STEP_AMOUNTS_NOTE}</p>
          </div>
          {stepTimers(step.text).map((timer, index) => {
            const key = `${step.seq}:${index}`;
            return <TimerRow key={key} mirror={mirror} step={page} total={ordered.length} timer={timer} end={timers.end(key)} now={timers.now}
              onStart={() => timers.start(key, timer.minutes)} />;
          })}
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
