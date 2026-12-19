"use client";

import Image from "next/image";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion, useReducedMotionConfig } from "motion/react";
import Button from "@/components/ui/Button";
import { PlayerShell } from "@/components/today/care/AwardPlayer";
import type { SparksApi } from "@/components/today/care/Sparks";
import { play, readMuted, silence, unlockAudio } from "@/components/today/care/sound";
import type { CareScene } from "@/components/today/care/shop/catalog";
import { INSTANT, SPRINGS } from "@/lib/design/motion";
import styles from "@/components/today/care/Awards.module.css";
import { named, sceneArt, type ScenePose } from "@/components/today/island/mascots";
import { useMascot } from "@/components/today/island/well-pet";

const SCENES: Record<CareScene, { during: ScenePose; after: ScenePose; title: string; doing: string; line: string }> = {
  massage: { during: "massage-1", after: "massage-2", title: "Massage",
    doing: "Sprout is having a massage.", line: "Sprout feels brand new." },
};
const HEARTS = [{ x: 0.36, at: 0.9 }, { x: 0.6, at: 1.7 }, { x: 0.46, at: 2.5 }];
const WISPS = [{ x: 0.3, delay: 0 }, { x: 0.52, delay: 0.9 }, { x: 0.7, delay: 1.8 }];

/** Plays a care item scene (e.g. massage) with sparks, steam wisps, and reduced-motion poster fallback. */
export default function CareScenePlayer({ scene, onClose }: { scene: CareScene; onClose: () => void }) {
  const reduce = useReducedMotionConfig() ?? false, mascot = useMascot(), art = SCENES[scene];
  const sparks = useRef<SparksApi | null>(null);
  const timers = useRef<{ after?: ReturnType<typeof setTimeout>; words?: ReturnType<typeof setTimeout> }>({});
  const clearTimers = () => { clearTimeout(timers.current.after); clearTimeout(timers.current.words); };
  const [run, setRun] = useState(0), [step, setStep] = useState<"during" | "after" | "done">("during");
  const phase = reduce ? "done" : step, relaxed = phase === "during";

  useLayoutEffect(() => { if (!reduce && !readMuted()) unlockAudio(); }, [reduce]);
  useEffect(() => {
    if (reduce) return;
    timers.current.after = setTimeout(() => {
      setStep("after"); sparks.current?.burst(175, 200, 14); if (!readMuted()) play("plink");
    }, 3800);
    timers.current.words = setTimeout(() => setStep("done"), 4300);
    return clearTimers;
  }, [run, reduce]);

  return <PlayerShell label={`Care: ${art.title}`} material="wood" title={art.title} line={named(art.line, mascot)}
    spoken={named(phase === "done" ? `${art.title}. ${art.line}` : art.doing, mascot)} showWords={phase === "done"}
    sparksRef={sparks} onEscape={() => { clearTimers(); onClose(); }}
    rightControl={<>
      {phase === "done" && !reduce && <Button variant="ghost" size="sm" onClick={() => { setStep("during"); setRun((n) => n + 1); }}>Replay</Button>}
      <Button variant="secondary" size="sm" onClick={() => { clearTimers(); silence(); onClose(); }}>Done</Button>
    </>}>
    <div aria-hidden="true" className={styles.careStage} key={run}>
      {relaxed && WISPS.map((w, i) => <motion.span key={`w${i}`} className={styles.careWisp} style={{ left: `${w.x * 100}%` }}
        initial={{ opacity: 0, y: 0, scale: 0.8 }} animate={{ opacity: [0, 0.7, 0], y: -70, scale: 1.4 }}
        transition={{ duration: 2.6, delay: w.delay, repeat: Infinity, repeatDelay: 0.4, ease: "easeOut" }} />)}
      <motion.span className={styles.careFrame} initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
        animate={relaxed ? { opacity: 1, scale: [1, 1.012, 1], scaleY: [1, 0.982, 1] } : { opacity: 0, scale: 1, scaleY: 1 }}
        transition={relaxed ? { opacity: SPRINGS.smooth, scale: { duration: 2.4, repeat: Infinity, ease: "easeInOut" },
          scaleY: { duration: 2.4, repeat: Infinity, ease: "easeInOut" } } : reduce ? INSTANT : SPRINGS.smooth}>
        <Image src={sceneArt(mascot, art.during)} alt="" fill sizes="320px" priority className={styles.careArt} draggable={false} />
      </motion.span>
      <motion.span className={styles.careFrame} initial={reduce ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.96 }}
        animate={relaxed ? { opacity: 0, scale: 0.96 } : { opacity: 1, scale: 1 }}
        transition={relaxed || reduce ? INSTANT : SPRINGS.bouncy}>
        <Image src={sceneArt(mascot, art.after)} alt="" fill sizes="320px" priority className={styles.careArt} draggable={false} />
      </motion.span>
      {relaxed && HEARTS.map((h, i) => <motion.svg key={`h${i}`} className={styles.careHeart} viewBox="0 0 16 16"
        style={{ left: `${h.x * 100}%` }} initial={{ opacity: 0, y: 0, scale: 0.6 }}
        animate={{ opacity: [0, 1, 0], y: -60, scale: 1 }} transition={{ duration: 1.6, delay: h.at, ease: "easeOut" }}>
        <path d="M8 14s-5.5-3.4-5.5-7.2A3 3 0 0 1 8 5a3 3 0 0 1 5.5 1.8C13.5 10.6 8 14 8 14Z" />
      </motion.svg>)}
    </div>
  </PlayerShell>;
}
