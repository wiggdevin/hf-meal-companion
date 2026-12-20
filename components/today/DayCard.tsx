"use client";

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { animate, motion, useMotionValue, useReducedMotionConfig, type AnimationPlaybackControls } from "motion/react";
import CalendarFace from "@/components/today/CalendarFace";
import CupSlot from "@/components/today/CupSlot";
import OverviewFace, { type CockpitData } from "@/components/today/overview/OverviewFace";
import { CardToneContext } from "@/components/ui/CardFrame";
import { FADES, INSTANT, SPRINGS, SWAP } from "@/lib/design/motion";
import { selectionHaptic } from "@/lib/haptics";
import styles from "@/components/today/DayCard.module.css";

type DayFace = "calendar" | "overview";
const DAY_FACES: readonly DayFace[] = ["calendar", "overview"];
const FACE_LABEL: Record<DayFace, string> = { calendar: "Calendar", overview: "Overview" };
const DAY_CARD_TONE = { depth: 0, face: "raised" } as const;

/** Two-face Day card with shared Rest/Training + Cup header, roving tab switch, and spring height transitions. */
export default function DayCard({ calendar, overview }: { calendar: ReactNode; overview: CockpitData }) {
  const reduce = useReducedMotionConfig() ?? false, panelId = useId();
  const [face, setFace] = useState<DayFace>("overview");
  const facesRef = useRef<HTMLDivElement | null>(null), tabs = useRef(new Map<DayFace, HTMLButtonElement>());
  const height = useMotionValue(0), running = useRef<AnimationPlaybackControls | null>(null);
  const lockedFrom = useRef<number | null>(null), settledFace = useRef<DayFace>("overview");
  const { dayType, water, onAddCup, onSetCups } = overview;

  useLayoutEffect(() => {
    const el = facesRef.current; if (!el) return;
    height.jump(el.offsetHeight);
    const unsub = height.on("change", (v) => { if (running.current) el.style.height = `${v}px`; });
    const obs = typeof ResizeObserver === "function" ? new ResizeObserver(() => { if (!running.current) height.jump(el.offsetHeight); }) : null;
    obs?.observe(el);
    return () => { unsub(); obs?.disconnect(); running.current?.stop(); running.current = null; };
  }, [height]);

  useLayoutEffect(() => {
    const el = facesRef.current;
    if (settledFace.current === face || !el) return;
    settledFace.current = face;
    const from = lockedFrom.current; lockedFrom.current = null;
    const held = el.style.height; el.style.height = ""; const to = el.offsetHeight; el.style.height = held;
    if (from === null) return;
    if (reduce || Math.abs(to - from) < 1) {
      running.current?.stop(); running.current = null; el.style.height = ""; height.jump(to); return;
    }
    el.style.height = `${from}px`; if (!running.current) height.jump(from);
    const controls = animate(height, to, { ...SPRINGS.smooth, onComplete: () => {
      if (running.current !== controls) return;
      running.current = null; el.style.height = ""; height.jump(el.offsetHeight);
    } });
    running.current = controls;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [face]);

  const switchFace = (next: DayFace) => {
    if (next === face) return;
    lockedFrom.current = height.get(); setFace(next); selectionHaptic();
  };
  const onTabKey = (e: KeyboardEvent, current: DayFace) => {
    const at = DAY_FACES.indexOf(current);
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: -at, End: DAY_FACES.length - 1 - at }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const next = DAY_FACES[(at + step + DAY_FACES.length) % DAY_FACES.length];
    switchFace(next); tabs.current.get(next)?.focus({ preventScroll: true });
  };
  const facePanel = (self: DayFace, children: ReactNode) => {
    const active = self === face;
    const anim = reduce ? { animate: { opacity: active ? 1 : 0 }, transition: INSTANT }
      : active ? { animate: SWAP.shown, transition: { ...FADES.base, duration: 0.3, delay: 0.02 } }
      : { animate: SWAP.hidden, transition: FADES.quick };
    return <motion.div key={self} id={`${panelId}-${self}`} role="tabpanel" aria-labelledby={`${panelId}-tab-${self}`}
      className={styles.face} data-active={active || undefined} data-face={self}
      inert={!active} aria-hidden={!active || undefined} initial={false} {...anim}>{children}</motion.div>;
  };

  return <section className={`shell ${styles.card}`} aria-label="Day" data-face={face}>
    <div className={`surface ${styles.surface}`}>
      <header className={styles.header}>
        <div className={styles.headerRow}>
          {dayType && <span className={styles.dayType} data-day-type={dayType === "rest" ? "rest" : "training"}>
            {dayType === "rest" ? "Rest" : "Training"}
          </span>}
          <div className={styles.cup}><CupSlot water={water} onAddCup={onAddCup} onSetCups={onSetCups} /></div>
        </div>
        <div role="tablist" aria-label="Day card views" className={styles.track} data-faces={DAY_FACES.length}>
          <motion.span aria-hidden="true" className={styles.switchLens} initial={false}
            animate={{ x: `${DAY_FACES.indexOf(face) * 100}%` }} transition={reduce ? INSTANT : SPRINGS.snappy} />
          {DAY_FACES.map((f) => {
            const active = f === face;
            return <button key={f} type="button" role="tab" id={`${panelId}-tab-${f}`}
              ref={(el) => { if (el) tabs.current.set(f, el); else tabs.current.delete(f); }}
              aria-selected={active} aria-controls={`${panelId}-${f}`} tabIndex={active ? 0 : -1}
              data-active={active || undefined} className={styles.segment}
              onClick={() => switchFace(f)} onKeyDown={(e) => onTabKey(e, f)}>{FACE_LABEL[f]}</button>;
          })}
        </div>
      </header>
      <CardToneContext.Provider value={DAY_CARD_TONE}>
        <div ref={facesRef} className={styles.faces}>
          {facePanel("calendar", <CalendarFace calendar={calendar} data={overview} active={face === "calendar"} />)}
          {facePanel("overview", <OverviewFace data={overview} active={face === "overview"} />)}
        </div>
      </CardToneContext.Provider>
    </div>
  </section>;
}
