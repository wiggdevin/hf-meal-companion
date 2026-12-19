"use client";

import { APP_NAME } from "@/lib/brand";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotionConfig } from "motion/react";
import { FADES, INSTANT, SPRINGS } from "@/lib/design/motion";
import { requestTour } from "@/components/tour/tour-seen";
import styles from "@/components/tour/TourOffer.module.css";

export const OFFER_MS = 6000;

/** "How <app> works?" bubble beside the companion; stays open while focused. */
export default function TourOffer({ shown, origin, floating = false }: {
  shown: number; origin: () => Element | null; floating?: boolean;
}) {
  const reduce = useReducedMotionConfig() ?? false;
  const [open, setOpen] = useState(false);
  const [lastShown, setLastShown] = useState(shown);
  const self = useRef<HTMLButtonElement>(null);
  if (lastShown !== shown) { setLastShown(shown); if (shown > 0) setOpen(true); }
  useEffect(() => {
    if (!open) return;
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      timer = setTimeout(() => {
        if (self.current && self.current === document.activeElement) arm();
        else setOpen(false);
      }, OFFER_MS);
    };
    arm();
    return () => clearTimeout(timer);
  }, [open, shown]);
  const bubble = open && <motion.button key="offer" ref={self} type="button" aria-haspopup="dialog"
    className={`tap matte-reset ${styles.bubble} ${floating ? styles.floating : ""}`}
    style={{ originX: 0, originY: 0.5 }}
    initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6, x: -8 }}
    animate={{ opacity: 1, scale: 1, x: 0 }}
    exit={reduce ? { opacity: 0, transition: INSTANT } : { opacity: 0, scale: 0.8, transition: FADES.quick }}
    transition={reduce ? INSTANT : SPRINGS.bouncy}
    onClick={() => { setOpen(false); requestTour(origin()); }}>
    {`How ${APP_NAME} works?`}</motion.button>;
  return reduce ? bubble || null : <AnimatePresence>{bubble}</AnimatePresence>;
}
