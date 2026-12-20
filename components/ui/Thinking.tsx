"use client";
import { useEffect, useId, useState } from "react";
import { useReducedMotion } from "motion/react";
import styles from "./Thinking.module.css";

export const THINKING_HINT_MS = 6000, THINKING_HINT = "Still working — this one takes a moment";
const ORBS = [{ tone: styles.olive, r: 5.5 }, { tone: styles.sage, r: 5 }, { tone: styles.wheat, r: 4.5 }] as const;

export default function Thinking({ label, size = "inline", hint = THINKING_HINT, hintAfterMs = THINKING_HINT_MS,
  announce = true, className = "" }: {
  label: string; size?: "inline" | "compact"; hint?: string | false; hintAfterMs?: number; announce?: boolean; className?: string;
}) {
  const reduce = useReducedMotion() === true, filterId = `thinking-goo-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (hint === false) return;
    const t = setTimeout(() => setElapsed(true), hintAfterMs); return () => clearTimeout(t);
  }, [hint, hintAfterMs]);
  const compact = size === "compact", showHint = elapsed && hint !== false, text = compact ? "text-tiny" : "text-caption";
  return <span role={announce ? "status" : undefined} aria-live={announce ? "polite" : undefined} data-thinking={size}
    data-motion={reduce ? "reduced" : "full"}
    className={[styles.root, compact ? styles.compact : styles.inline, reduce && styles.reduced, className].filter(Boolean).join(" ")}>
    {reduce ? <span className={styles.dot} aria-hidden="true" /> : <svg className={styles.orbs} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs><filter id={filterId} x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur in="SourceGraphic" stdDeviation="2" result="blur" />
        <feColorMatrix in="blur" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 16 -6" />
      </filter></defs>
      <g filter={`url(#${filterId})`}>{ORBS.map((o, i) => <g key={i} className={styles.orbit} style={{ rotate: `${i * 120}deg` }}>
        <circle className={`${styles.orb} ${o.tone}`} cx="24" cy="16" r={o.r} /></g>)}</g>
    </svg>}
    <span className={styles.text}>
      {compact && showHint ? <span key="hint" data-thinking-hint="true" className={`${styles.hint} ${text}`}>{hint}</span>
        : <span className={`${styles.label} ${text} font-medium`}>{label}</span>}
      {!compact && showHint && <span data-thinking-hint="true" className={`${styles.hint} text-tiny`}>{hint}</span>}
    </span>
  </span>;
}
