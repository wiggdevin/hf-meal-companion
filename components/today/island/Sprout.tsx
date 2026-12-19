"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useAnimationControls, useReducedMotionConfig } from "motion/react";
import { FADES, INSTANT, SPRINGS } from "@/lib/design/motion";
import type { PetState, PetWhen } from "@/lib/today/pet-mood";
import { MASCOTS, type MascotKey } from "@/components/today/island/mascots";
import { wellArt } from "@/components/today/island/well-pet";
import styles from "@/components/today/island/Sprout.module.css";
import TourOffer from "@/components/tour/TourOffer";

export { SPROUT_HERO_ART, SproutFigure, type SproutPose } from "@/components/today/island/SproutFigure";
export type Glance = { x: number; key: number } | null;

async function hopOnce(hop: ReturnType<typeof useAnimationControls>) {
  await hop.start({ scaleX: 1.07, scaleY: 0.9, y: 2 }, SPRINGS.snappy);
  await hop.start({ scaleX: 0.95, scaleY: 1.06, y: -12 }, SPRINGS.snappy);
  await hop.start({ scaleX: 1, scaleY: 1, y: 0 }, SPRINGS.bouncy);
}

/** Interactive companion stage inside the Overview companion row. */
export default function SproutStage({ state, glance, bounce, when = "today", figureOnly = false, mascot = "sprout" }: {
  state: PetState; glance: Glance; bounce: number; when?: PetWhen; mascot?: MascotKey; figureOnly?: boolean;
}) {
  const reduce = useReducedMotionConfig() ?? false, self = useRef<HTMLButtonElement | null>(null);
  const [look, setLook] = useState(0), [hello, setHello] = useState(0), [taps, setTaps] = useState(0);
  const hop = useAnimationControls();
  useEffect(() => { if (!hello) return; const t = setTimeout(() => setHello(0), 2400); return () => clearTimeout(t); }, [hello]);
  useEffect(() => {
    if (!glance || reduce || !self.current) return;
    const box = self.current.getBoundingClientRect();
    setLook(Math.max(-1, Math.min(1, (glance.x - (box.left + box.width / 2)) / 120)));
    const t = setTimeout(() => setLook(0), 2400); return () => clearTimeout(t);
  }, [glance, reduce]);
  useEffect(() => { if (bounce > 0 && !reduce) void hopOnce(hop); }, [bounce, hop, reduce]);

  const vitality = state.vitality === null ? null : Math.round(state.vitality * 100);
  const name = MASCOTS[mascot].name, art = wellArt(mascot, state.mood), still = reduce || undefined;
  return <div className={styles.stage} data-mood={state.mood}>
    <button ref={self} type="button" className={`tap ${styles.pet}`} aria-label={`${name}. Say hello`}
      onClick={() => { setHello((c) => c + 1); setTaps((c) => c + 1); if (!reduce) void hopOnce(hop); }}>
      <span aria-hidden="true" className={styles.shadow} data-still={still} />
      <span aria-hidden="true" className={styles.reflection} data-still={still}>
        <Image src={art} alt="" fill sizes="104px" draggable={false} className={styles.img} />
      </span>
      <motion.span className={styles.lean} initial={false} animate={{ rotate: look * 6, x: look * 4 }}
        transition={reduce ? INSTANT : SPRINGS.smooth}>
        <motion.span className={styles.hop} animate={hop}>
          <span className={styles.breath} data-still={still}>
            <AnimatePresence initial={false}>
              <motion.span key={`${mascot}-${state.mood}`} className={styles.frame} initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={reduce ? INSTANT : FADES.base}>
                <Image src={art} alt="" fill sizes="104px" draggable={false} className={styles.img} />
              </motion.span>
            </AnimatePresence>
          </span>
        </motion.span>
      </motion.span>
    </button>
    {figureOnly && <TourOffer shown={taps} origin={() => self.current} floating />}
    <div className={figureOnly ? "sr-only" : styles.status}>
      <span className={styles.name}>{name}</span>
      <span className={styles.line} aria-live="polite">{hello ? `${name} says hello back.` : state.line}</span>
      {!figureOnly && <TourOffer shown={taps} origin={() => self.current} />}
      {vitality !== null && <>
        <span aria-hidden="true" className={styles.meterRow}>
          <span>{when === "past" ? "Care that day" : "Care today"}</span><span>{vitality}%</span>
        </span>
        <span role="meter" aria-label={`${name}'s wellbeing`} aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={vitality} aria-valuetext={`${vitality} percent`} className={styles.meter}
          data-band={vitality < 34 ? "low" : vitality < 67 ? "mid" : "high"}>
          <motion.span className={styles.meterFill} initial={false} animate={{ width: `${Math.max(8, vitality)}%` }}
            transition={reduce ? INSTANT : SPRINGS.bouncy} />
        </span>
      </>}
    </div>
  </div>;
}
