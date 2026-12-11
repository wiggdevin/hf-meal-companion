"use client";
/**
 * Cook mode (Phase 20 2a R5, D10): a full-screen dialog like Shop mode. The ingredients come first,
 * then one step per page with Back and Next. A step that names a time ("8 minutes", "5 to 7
 * minutes", "1 hour") offers a timer for it; a range starts its lower bound. Timers run while the
 * dialog is open, from an end time, so a page change never stops one. The screen is kept on where
 * the browser allows it. Escape or Close leaves.
 */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import { lockBodyScroll } from "@/lib/dom/scroll-lock";
import { useWakeLock } from "@/lib/hooks/useWakeLock";
import type { CookLine } from "@/lib/recipes/adapt";
import { displayAmount } from "@/lib/recipes/preview-display";
import { stepTimers, timeLeft, timerLabel, type StepTimer } from "@/lib/recipes/step-timers";
import { CARD_AMOUNT, CARD_BODY } from "@/lib/design/meal-type";

export type CookStep = { seq: number; text: string };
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

function TimerRow({ timer, end, now, onStart }: { timer: StepTimer; end: number | undefined; now: number; onStart: () => void }) {
  if (end === undefined) {
    return <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" onClick={onStart}>{timerLabel(timer)}</Button>
      {timer.range && <span className="text-tiny text-muted">The step says {timer.phrase}.</span>}
    </div>;
  }
  const left = end - now;
  return <p role="status" className="m-0 flex min-h-11 items-center text-body font-medium tabular-nums">
    {left > 0 ? `${timeLeft(left)} left` : `Timer done: ${timer.phrase}`}</p>;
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
  const ordered = [...steps].sort((a, b) => a.seq - b.seq);
  useEffect(() => lockBodyScroll(document.body), []);
  useEffect(() => { rootRef.current?.focus(); }, []);
  const step = page > 0 ? ordered[page - 1] : null;

  return createPortal(<div ref={rootRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Cook mode"
    onKeyDown={(event) => { if (event.key === "Escape") onExit(); }}
    className="fixed inset-0 z-[60] overflow-y-auto overscroll-contain bg-paper text-charcoal outline-none">
    <div className="mx-auto flex min-h-full w-full max-w-xl flex-col gap-4 px-4 pb-16 pt-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="m-0 text-title font-semibold">Cook</h2>
          <p className="m-0 text-tiny text-muted">{title}</p>
        </div>
        <Button variant="secondary" onClick={onExit}>Close</Button>
      </header>
      {wake === "unsupported" && <p className="m-0 text-tiny text-muted">Your screen may lock while you cook.</p>}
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
          {stepTimers(step.text).map((timer, index) => {
            const key = `${step.seq}:${index}`;
            return <TimerRow key={key} timer={timer} end={timers.end(key)} now={timers.now}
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
