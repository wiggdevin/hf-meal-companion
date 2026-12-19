"use client";

import { useId, type ReactNode } from "react";
import { motion, useReducedMotionConfig } from "motion/react";
import { INSTANT, SPRINGS } from "@/lib/design/motion";
import styles from "@/components/today/island/Island.module.css";

/** Jelly-tube ring gauge derived from `currentColor` via the `colorClass` utility. */
export default function Ring({ share, size = 64, stroke = 5, colorClass, onLight = false, children }: {
  share: number; size?: number; stroke?: number; colorClass: string; onLight?: boolean; children?: ReactNode;
}) {
  const reduce = useReducedMotionConfig() ?? false;
  const gradient = `${useId().replace(/:/g, "")}-jelly`;
  const r = (size - stroke) / 2;
  const c = size / 2;
  const clamped = Math.max(0, Math.min(1, share));
  const shown = clamped > 0;
  const draw = { pathLength: shown ? clamped : 0.001, opacity: shown ? 1 : 0 };
  const transition = reduce ? INSTANT : SPRINGS.bouncy;
  const arcProps = { cx: c, cy: c, fill: "none", strokeLinecap: "round" as const,
    transform: `rotate(-90 ${c} ${c})`, initial: false as const, animate: draw, transition };
  return <span className={styles.ring} style={{ width: size, height: size }}>
    {!onLight && size >= 56 && <span aria-hidden="true" className={`${styles.ringSpill} ${colorClass}`} />}
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true"
      className={`${styles.ringSvg} ${colorClass}`}>
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2={size} gradientUnits="userSpaceOnUse">
          <stop offset="0" className={styles.stopHi} />
          <stop offset="0.55" className={styles.stopMid} />
          <stop offset="1" className={styles.stopLo} />
        </linearGradient>
      </defs>
      <circle cx={c} cy={c} r={r} fill="none" strokeWidth={stroke}
        className={onLight ? styles.ringTrackLight : styles.ringTrack} />
      <motion.circle {...arcProps} r={r} strokeWidth={stroke} stroke={`url(#${gradient})`} className={styles.ringArc} />
      <motion.circle {...arcProps} r={r - stroke * 0.18} strokeWidth={Math.max(1, stroke * 0.26)} className={styles.ringGloss} />
      <motion.g initial={false} animate={{ rotate: clamped * 360, opacity: shown ? 1 : 0 }} transition={transition}>
        <circle cx={c} cy={c} r={c} fill="none" stroke="none" />
        <circle cx={c} cy={stroke / 2} r={Math.max(1, stroke * 0.24)} className={styles.ringCap} />
      </motion.g>
    </svg>
    <span className={styles.ringCentre}>{children}</span>
  </span>;
}
