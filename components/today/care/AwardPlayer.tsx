"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { AnimatePresence, motion, useReducedMotionConfig } from "motion/react";
import Button from "@/components/ui/Button";
import Sparks, { type SparksApi } from "@/components/today/care/Sparks";
import { BatScene, FlexScene, TokenScene } from "@/components/today/care/scenes";
import { play, readMuted, silence, unlockAudio, writeMuted, type Cue } from "@/components/today/care/sound";
import type { Award } from "@/components/today/care/awards";
import { FADES, INSTANT, SPRINGS } from "@/lib/design/motion";
import styles from "@/components/today/care/Awards.module.css";
import { named } from "@/components/today/island/mascots";
import { useMascot } from "@/components/today/island/well-pet";

/** Shared modal player frame (dimmed backdrop, Sparks, animated words, live region, controls) with focus restore. */
export function PlayerShell({ label, material, scene, modal, title, line, spoken, showWords, blur,
  leftControl, rightControl, sparksRef, onEscape, children }: {
  label: string; material: string; scene?: string; modal?: boolean; title: string; line: string;
  spoken: string; showWords: boolean; blur?: boolean; leftControl?: ReactNode; rightControl: ReactNode;
  sparksRef: RefObject<SparksApi | null>; onEscape: () => void; children: ReactNode;
}) {
  const reduce = useReducedMotionConfig() ?? false, self = useRef<HTMLDivElement | null>(null);
  const onEscapeRef = useRef(onEscape);
  useEffect(() => { onEscapeRef.current = onEscape; }, [onEscape]);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const home = self.current?.parentElement ?? null;
    self.current?.focus({ preventScroll: true });
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); silence(); onEscapeRef.current(); } };
    document.addEventListener("keydown", onKey);
    return () => {
      silence(); document.removeEventListener("keydown", onKey);
      (opener?.isConnected ? opener : home)?.focus?.({ preventScroll: true });
    };
  }, []);
  return <motion.div ref={self} role="dialog" aria-modal={modal || undefined} aria-label={label} tabIndex={-1}
    className={`matte ${styles.player}`} data-material={material} data-scene={scene}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={reduce ? INSTANT : FADES.base}>
    <div aria-hidden="true" className={styles.dim} />
    {children}
    <Sparks ref={sparksRef} still={reduce} />
    <AnimatePresence>
      {showWords && <motion.div key="words" className={styles.words}
        initial={reduce ? { opacity: 0 } : blur ? { opacity: 0, y: 12, filter: "blur(6px)" } : { opacity: 0, y: 12 }}
        animate={blur ? { opacity: 1, y: 0, filter: "blur(0px)", transitionEnd: { filter: "none" } } : { opacity: 1, y: 0 }}
        transition={reduce ? INSTANT : blur ? { ...SPRINGS.smooth, delay: 0.1 } : SPRINGS.smooth}>
        <p className={styles.title}>{title}</p><p className={styles.line}>{line}</p>
      </motion.div>}
    </AnimatePresence>
    <p className="sr-only" aria-live="polite">{spoken}</p>
    <div className={styles.controls}>{leftControl ?? <span />}<div>{rightControl}</div></div>
  </motion.div>;
}

/** Plays an award celebration inside the open card/modal with mute, skip, replay, and Escape support. */
export default function AwardPlayer({ award, onClose, modal = false }: {
  award: Award; onClose: () => void; modal?: boolean;
}) {
  const reduce = useReducedMotionConfig() ?? false, mascot = useMascot();
  const sparks = useRef<SparksApi | null>(null), mutedNow = useRef(false), closing = useRef(false);
  const [run, setRun] = useState(0), [skipped, setSkipped] = useState(false);
  const [done, setDone] = useState(false), [muted, setMuted] = useState(false);

  useLayoutEffect(() => {
    const saved = readMuted(); mutedNow.current = saved;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMuted(saved);
    if (!reduce && !saved) unlockAudio();
  }, [reduce]);

  const cue = (sound: Cue) => { if (!mutedNow.current && !reduce && !closing.current) play(sound); };
  const close = () => { silence(); closing.current = true; onClose(); };
  const Scene = award.scene === "flex" ? FlexScene : award.scene === "bat" ? BatScene : TokenScene;
  const line = named(award.line, mascot);
  return <PlayerShell label={`Award: ${award.title}`} material={award.material} scene={award.scene} modal={modal}
    title={award.title} line={line} spoken={done ? named(`${award.title}. ${award.line}`, mascot) : ""}
    showWords={done} blur sparksRef={sparks} onEscape={() => { closing.current = true; onClose(); }}
    leftControl={<Button variant="ghost" size="sm" aria-pressed={!muted} onClick={() => {
      const next = !muted; mutedNow.current = next; writeMuted(next); setMuted(next);
      if (next) silence(); else unlockAudio();
    }}>{muted ? "Sound off" : "Sound on"}</Button>}
    rightControl={done ? <>
      {!reduce && <Button variant="ghost" size="sm" onClick={() => { setSkipped(false); setDone(false); setRun((n) => n + 1); }}>Replay</Button>}
      <Button variant="secondary" size="sm" onClick={close}>Done</Button>
    </> : <Button variant="ghost" size="sm" onClick={() => { silence(); setSkipped(true); setRun((n) => n + 1); }}>Skip</Button>}>
    <div className={styles.box} key={run}>
      <Scene award={award} sparks={sparks} cue={cue} final={reduce || skipped} onDone={() => setDone(true)} />
    </div>
  </PlayerShell>;
}
