"use client";

import type { ReactNode } from "react";
import Image from "next/image";
import { AnimatePresence, motion, useReducedMotionConfig } from "motion/react";
import { FADES, INSTANT } from "@/lib/design/motion";
import { MASCOTS, type MascotKey, type MascotPose } from "@/components/today/island/mascots";
import styles from "@/components/today/island/SproutFigure.module.css";

export type SproutPose = MascotPose;
export const SPROUT_HERO_ART: Record<SproutPose, string> = MASCOTS.sprout.art;

/** Presentational companion figure with breathing loop and cross-fading pose swaps. */
export function SproutFigure({ mood, size = 240, label, breathe = true, shadow = true, priority = false,
  className = "", children, mascot = "sprout" }: {
  mood: SproutPose; size?: number; label?: string; breathe?: boolean; shadow?: boolean;
  priority?: boolean; className?: string; children?: ReactNode; mascot?: MascotKey;
}) {
  const reduce = useReducedMotionConfig() ?? false;
  const still = reduce || !breathe || undefined;
  return <span className={`${styles.figure} ${className}`} style={{ width: size, height: size }}
    role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} data-pose={mood}>
    {shadow && <span aria-hidden="true" className={styles.shadow} data-still={still} />}
    <span className={styles.breath} data-still={still}>
      <AnimatePresence initial={false}>
        <motion.span key={`${mascot}-${mood}`} className={styles.frame} initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={reduce ? INSTANT : FADES.base}>
          <Image src={MASCOTS[mascot].art[mood]} alt="" fill sizes={`${size}px`} priority={priority}
            draggable={false} className={styles.img} />
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  </span>;
}
