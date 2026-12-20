"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotionConfig } from "motion/react";
import { FADES, INSTANT, SPRINGS } from "@/lib/design/motion";
import { selectionHaptic } from "@/lib/haptics";
import type { OrbitWater } from "@/lib/today/health-orbit";
import { guardSelection, MAX_CUPS } from "@/lib/today/water-gesture";
import { clampPending, createWaterScrub, scrubParts, scrubText } from "@/lib/today/water-scrub";
import { formatWater, formatWaterDelta, formatWaterOf, stepPhrase, waterNumber } from "@/lib/water-units";
import styles from "@/components/today/CupSlot.module.css";

export function cupName(water: OrbitWater | undefined): string {
  if (!water) return "Add a cup of water.";
  const unit = water.unit ?? "cups", cups = Math.max(0, water.cups);
  const summary = water.goal > 0 ? formatWaterOf(cups, water.goal, unit) : formatWater(cups, unit);
  return `Add ${stepPhrase(unit)} of water. ${summary}.`;
}
type Scrub = { pending: number; top: number; base: number };
const capped = (cups: number) => Math.min(MAX_CUPS, Math.max(0, cups));
const DROP = "M10 1.5C10 1.5 3.5 9 3.5 13.2a6.5 6.5 0 0 0 13 0C16.5 9 10 1.5 10 1.5Z";

/** Day card water pill: tap adds one cup; hold-and-slide or arrow keys adjust by multiple cups. */
export default function CupSlot({ water, onAddCup, onSetCups }: {
  water?: OrbitWater; onAddCup?: () => void; onSetCups?: (cups: number) => void;
}) {
  const reduce = useReducedMotionConfig() ?? false, hintId = useId(), clip = `cup-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const pillRef = useRef<HTMLButtonElement>(null), suppressClick = useRef(false), pressed = useRef(false);
  const [scrub, setScrub] = useState<Scrub | null>(null), [keyed, setKeyed] = useState(0);
  const [rig] = useState(() => {
    const latest: { onSetCups?: (cups: number) => void; pill: HTMLElement | null } = { pill: null };
    let base = 0, release: (() => void) | null = null;
    const close = () => { release?.(); release = null; setScrub(null); };
    const machine = createWaterScrub({
      onHold: () => {
        release = guardSelection(document); setKeyed(0);
        const rect = latest.pill?.getBoundingClientRect();
        setScrub({ pending: 0, top: rect ? rect.bottom + 12 : 16, base }); selectionHaptic();
      },
      onStep: (pending) => { setScrub((s) => (s ? { ...s, pending } : s)); selectionHaptic(); },
      onCommit: (pending) => { close(); setKeyed(0); latest.onSetCups?.(capped(base + pending)); },
      onCancel: close,
    });
    return {
      machine, press(x: number, y: number, c: number) { base = c; machine.down(x, y, c, MAX_CUPS); },
      update(next: typeof latest) { Object.assign(latest, next); },
      dispose() { machine.cancel(); release?.(); release = null; },
    };
  });
  useEffect(() => { rig.update({ onSetCups, pill: pillRef.current }); });
  useEffect(() => () => rig.dispose(), [rig]);
  useEffect(() => {
    if (!scrub) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") rig.machine.cancel(); };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  }, [scrub, rig]);

  const unit = water?.unit ?? "cups", cups = water?.cups ?? 0, goal = water?.goal ?? 0;
  const canScrub = Boolean(water && onSetCups && onAddCup), shown = (scrub?.base ?? cups) + (scrub?.pending ?? keyed);
  const top = 21 - 19 * Math.max(0, Math.min(1, goal > 0 ? shown / goal : 0));
  const total = scrub ? Math.max(0, scrub.base + scrub.pending) : 0;
  const scale = Math.max(goal, scrub?.base ?? 0, total, 1), pct = (n: number) => `${Math.min(100, (n / scale) * 100)}%`;

  return <>
    <motion.button ref={pillRef} type="button" className={`tap ${styles.pill}`} disabled={!water || !onAddCup}
      data-keyed={keyed !== 0 || undefined} data-cup-control="" aria-label={cupName(water)}
      aria-describedby={canScrub ? hintId : undefined} whileTap={reduce ? undefined : { scale: 0.96 }} transition={SPRINGS.snappy}
      onPointerDown={(e) => {
        suppressClick.current = false; if (!canScrub || (e.pointerType === "mouse" && e.button !== 0)) return;
        pressed.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); rig.press(e.clientX, e.clientY, cups);
      }}
      onPointerMove={(e) => rig.machine.move(e.clientX, e.clientY)}
      onPointerUp={() => { if (pressed.current && rig.machine.up() !== "tap") suppressClick.current = true; pressed.current = false; }}
      onPointerCancel={() => { pressed.current = false; rig.machine.cancel(); }}
      onLostPointerCapture={() => { if (rig.machine.phase !== "idle") rig.machine.cancel(); }}
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => {
        if (suppressClick.current) { suppressClick.current = false; return; }
        if (keyed !== 0 && onSetCups) { setKeyed(0); onSetCups(capped(cups + keyed)); } else onAddCup?.();
      }}
      onKeyDown={(e) => {
        suppressClick.current = false; if (!canScrub || scrub !== null) return;
        const d = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
        if (d !== 0) { e.preventDefault(); setKeyed((k) => clampPending(k + d, cups, MAX_CUPS)); }
        else if (e.key === "Escape" && keyed !== 0) { e.preventDefault(); setKeyed(0); }
      }}
      onBlur={() => setKeyed(0)}>
      <svg className={styles.drop} width="20" height="22" viewBox="0 0 20 22" aria-hidden="true" focusable="false">
        <defs><clipPath id={clip}><path d={DROP} /></clipPath></defs>
        <rect className={styles.dropFill} x="0" y={top.toFixed(2)} width="20" height="22" clipPath={`url(#${clip})`} />
        <path className={styles.dropLine} d={DROP} />
      </svg>
      <span className={styles.count} aria-hidden="true">
        {!water ? "Water" : keyed !== 0 ? formatWaterDelta(keyed, unit) : <>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span key={cups} className={styles.now} initial={reduce ? false : { y: 10, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }} exit={reduce ? { opacity: 0, transition: INSTANT } : { y: -10, opacity: 0, transition: FADES.quick }}
              transition={reduce ? INSTANT : SPRINGS.bouncy}>{waterNumber(cups, unit)}</motion.span>
          </AnimatePresence>
          {goal > 0 && <span className={styles.goal}>/{waterNumber(goal, unit)}</span>}
        </>}
      </span>
      <span className={styles.plus} aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <path d="M12 5v14M5 12h14" />
        </svg>
      </span>
      {canScrub && <span id={hintId} className="sr-only">Hold and slide right to add more at once. Arrow keys choose an amount; Enter logs it.</span>}
      <span className="sr-only" role="status" aria-live="polite">{keyed !== 0 ? scrubText(cups, keyed, goal, unit) : ""}</span>
    </motion.button>
    {typeof document !== "undefined" && createPortal(<AnimatePresence>{scrub && (() => {
      const { delta, after } = scrubParts(scrub.base, scrub.pending, goal, unit), low = Math.min(scrub.base, total);
      return <motion.div key="scrub" className={styles.scrubLayer} style={{ top: scrub.top }}
        initial={reduce ? false : { opacity: 0, y: -8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={reduce ? { opacity: 0, transition: INSTANT } : { opacity: 0, y: -8, scale: 0.98, transition: FADES.quick }}
        transition={reduce ? INSTANT : SPRINGS.snappy}>
        <div className={styles.scrubCard}>
          <span className={styles.scrubLabel} role="status" aria-live="polite">{delta} <span className={styles.scrubTotal}>→ {after}</span></span>
          <span className={styles.scrubTrack} aria-hidden="true">
            <span className={styles.scrubBase} style={{ width: pct(low) }} />
            {scrub.pending !== 0 && <span className={styles.scrubAdd} data-remove={scrub.pending < 0 || undefined}
              style={{ left: pct(low), width: pct(Math.abs(scrub.pending)) }} />}
            {goal > 0 && <span className={styles.scrubGoal} style={{ left: pct(goal) }} />}
          </span>
          <span className={styles.scrubHint} aria-hidden="true">{scrub.pending === 0 ? "Slide right to add, left to take back" : "Let go to log it"}</span>
        </div>
      </motion.div>;
    })()}</AnimatePresence>, document.body)}
  </>;
}
