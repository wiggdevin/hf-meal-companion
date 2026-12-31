"use client";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import CloseButton from "@/components/ui/CloseButton";
import Notice from "@/components/ui/Notice";
import { CONFIRM_MS, useButtonStatus } from "@/components/ui/useButtonStatus";
import { WEIGH_IN_UNDO_MS, coachWeightWriter, parseWeight, type LoggedWeight,
  type WeightWriter } from "@/components/coach/attachments/weigh-in";
import { SWAP, fade } from "@/lib/design/motion";
import type { WeightUnit } from "@/lib/health/units";
import styles from "./WeighInField.module.css";
export type { WeightUnit } from "@/lib/health/units";
export const TREND_ASK = "Show my weight trend";
export const SUGGESTIONS_ASK = "What do you suggest after today's weigh-in?";
function Swapped({ children, className, inline = false, ref }: {
  children: ReactNode; className?: string; inline?: boolean; ref?: Ref<HTMLElement>;
}) {
  const reduce = useReducedMotion(), present = useIsPresent();
  const props = { initial: reduce ? false : SWAP.hidden, animate: SWAP.shown, exit: SWAP.hidden,
    transition: fade("base", reduce), className, inert: !present, "aria-hidden": present ? undefined : true } as const;
  return inline ? <motion.span ref={ref as Ref<HTMLSpanElement>} {...props}>{children}</motion.span>
    : <motion.div ref={ref as Ref<HTMLDivElement>} {...props}>{children}</motion.div>;
}
export default function WeighInField({
  unit, disabled, value, onValueChange, onAsk, onClose, writer = coachWeightWriter,
}: {
  unit: WeightUnit; disabled?: boolean; value: string; onValueChange: (v: string) => void;
  /** Asks the chat what comes next. Outside a chat there is nobody to ask, so those buttons stay away. */
  onAsk?: (text: string) => void; onClose: () => void; writer?: WeightWriter;
}) {
  const id = useId(), input = useRef<HTMLInputElement | null>(null);
  const undoButton = useRef<HTMLButtonElement | null>(null), trendButton = useRef<HTMLButtonElement | null>(null);
  const closeButton = useRef<HTMLButtonElement | null>(null);
  const windowOver = useRef(false), undoing = useRef(false), cycle = useRef(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]), log = useButtonStatus(), undo = useButtonStatus();
  const [hint, setHint] = useState<string | null>(null), [failure, setFailure] = useState<string | null>(null);
  const [logged, setLogged] = useState<(LoggedWeight & { shown: string }) | null>(null);
  const [phase, setPhase] = useState<"entry" | "after">("entry"), [undoOpen, setUndoOpen] = useState(false);
  const later = (ms: number, run: () => void) => { timers.current.push(setTimeout(run, ms)); };
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  useEffect(() => {
    if (phase === "after") (undoButton.current ?? trendButton.current ?? closeButton.current)?.focus({ preventScroll: true });
    else input.current?.focus({ preventScroll: true });
  }, [phase]);
  function closeUndo() {
    windowOver.current = true; if (undoing.current) return;
    if (undoButton.current === document.activeElement) (trendButton.current ?? closeButton.current)?.focus();
    setUndoOpen(false);
  }
  async function submit() {
    if (disabled || log.status !== "idle") return;
    const parsed = parseWeight(value, unit);
    if ("hint" in parsed) {
      setHint(parsed.hint);
      input.current?.animate?.([{ transform: "translateX(0)" }, { transform: "translateX(-4px)" },
        { transform: "translateX(4px)" }, { transform: "translateX(0)" }], { duration: 150 });
      return;
    }
    setFailure(null);
    const shown = `${value.trim().replace(",", ".")} ${unit}`, result = await log.run(() => writer.log(parsed.kg));
    if (!result.ok) { setFailure(result.error instanceof Error ? result.error.message : "That weight did not save. Try again."); return; }
    setLogged({ ...result.value, shown }); onValueChange("");
    const mine = ++cycle.current; windowOver.current = false;
    const own = (run: () => void) => () => { if (cycle.current === mine) run(); };
    later(CONFIRM_MS, own(() => { setPhase("after"); setUndoOpen(true); }));
    later(CONFIRM_MS + WEIGH_IN_UNDO_MS, own(closeUndo));
  }
  async function undoLog() {
    if (!logged || undoing.current) return;
    setFailure(null); undoing.current = true;
    const result = await undo.run(() => writer.undo(logged.token)); undoing.current = false;
    if (!result.ok) {
      setFailure(result.error instanceof Error ? result.error.message : "Undo did not save.");
      if (windowOver.current) closeUndo(); return;
    }
    const back = logged.shown.replace(` ${unit}`, "");
    later(CONFIRM_MS, () => { onValueChange(back); setLogged(null); setUndoOpen(false); setPhase("entry"); });
  }
  return <div className={`matte-reset relative ${styles.card}`} role="group" aria-label="Weigh in">
    <AutoHeight spring="gentle"><AnimatePresence initial={false} mode="popLayout">
      {phase === "entry" ? <Swapped key="entry"><form className={styles.entry} noValidate
        onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label htmlFor={id} className="shrink-0 text-caption font-medium text-graphite">Weight</label>
        <div className={`field min-w-0 flex-1 ${hint ? styles.invalid : ""}`.trim()}>
          <input id={id} ref={input} type="text" inputMode="decimal" enterKeyHint="done" autoComplete="off"
            aria-label={`Weight in ${unit}`} aria-invalid={hint !== null} aria-describedby={hint ? `${id}-hint` : undefined}
            value={value} disabled={disabled} onChange={(e) => { onValueChange(e.target.value); setHint(null); }}
            className={`field-input text-title font-semibold ${styles.input}`} />
          <span className="pr-2 text-caption text-muted" aria-hidden="true">{unit}</span>
        </div>
        <Button type="submit" variant="primary" disabled={disabled} status={log.status} confirmLabel="Logged">Log</Button>
        <CloseButton label="Close weigh-in" onClick={onClose} />
      </form></Swapped> : <Swapped key="after" className={styles.after}>
        <p role="status" className={`m-0 text-body font-medium text-charcoal ${styles.done}`}>
          <span className={styles.tick} aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8"
              strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.4 6.6 11.4 12.5 4.8" /></svg>
          </span>Logged {logged?.shown}
          {undoOpen && <span className="sr-only">. Undo stays for {WEIGH_IN_UNDO_MS / 1000} seconds.</span>}
        </p>
        {logged?.note && <p className="m-0 text-tiny text-muted">{logged.note}</p>}
        <div className={styles.actions}>
          <AnimatePresence initial={false} mode="popLayout">{undoOpen && <Swapped key="undo" inline>
            <Button ref={undoButton} variant="ghost" size="sm" status={undo.status} confirmLabel="Undone" errorLabel="Try again"
              onClick={() => void undoLog()} style={{ "--undo-window": `${WEIGH_IN_UNDO_MS}ms` } as CSSProperties}
              leading={<svg className={styles.ring} width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="8" cy="8" r="6" pathLength={1} className={styles.ringTrack} />
                <circle cx="8" cy="8" r="6" pathLength={1} className={styles.ringLeft} />
              </svg>}>Undo</Button>
          </Swapped>}</AnimatePresence>
          {onAsk && <><Button ref={trendButton} variant="secondary" size="sm" onClick={() => onAsk(TREND_ASK)}>Your trend</Button>
            <Button variant="secondary" size="sm" onClick={() => onAsk(SUGGESTIONS_ASK)}>Suggestions</Button></>}
        </div>
        <CloseButton buttonRef={closeButton} label="Close weigh-in" onClick={onClose} className={styles.close} />
      </Swapped>}
    </AnimatePresence></AutoHeight>
    {(hint || failure) && <div className="px-2 pb-2">{hint
      ? <p id={`${id}-hint`} role="alert" className="m-0 px-2 text-tiny text-red-ink">{hint}</p>
      : <Notice tone="error" title={failure ?? ""} />}</div>}
  </div>;
}
