"use client";

import { ASSISTANT_NAME } from "@/lib/brand";
import Image from "next/image";
import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { SearchIcon } from "@/components/ui/icons";
import Chip from "@/components/ui/Chip";
import { FADES, INSTANT, SPRINGS } from "@/lib/design/motion";
import type { TourDemoKind, TourIconName } from "@/components/tour/tour-steps";
import styles from "@/components/tour/AppTour.module.css";

const HEART = "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z";
export function TourIcon({ name, size = 18 }: { name: TourIconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === "check" && <><circle cx="12" cy="12" r="9" /><path d="m8 12.5 2.8 2.7L16 9.5" /></>}
    {name === "checked" && <><circle cx="12" cy="12" r="9" fill="currentColor" />
      <path d="m8 12.5 2.8 2.7L16 9.5" stroke="var(--color-on-primary)" strokeWidth={2.25} /></>}
    {name === "swap" && <path d="M4 8h13m-4-4 4 4-4 4M20 16H7m4-4-4 4 4 4" />}
    {name === "expand" && <path d="m6 9 6 6 6-6" />}
    {(name === "heart" || name === "hearted") && <path d={HEART} fill={name === "hearted" ? "currentColor" : "none"} />}
  </svg>;
}
function useDemoClock(beats: readonly number[], reduce: boolean, still: number, key = ""): number {
  const [beat, setBeat] = useState(0), [lastKey, setLastKey] = useState(key);
  if (lastKey !== key) { setLastKey(key); setBeat(0); }
  useEffect(() => {
    if (reduce || !beats.length) return;
    const t = setTimeout(() => setBeat((b) => (b + 1) % beats.length), beats[beat] ?? 1000);
    return () => clearTimeout(t);
  }, [beat, beats, reduce]);
  return reduce ? still : beat;
}
type Finger = { x: number; y: number; down?: boolean; hold?: boolean } | null;
const sp = (reduce: boolean, s: typeof SPRINGS.smooth | typeof SPRINGS.snappy | typeof SPRINGS.bouncy) => (reduce ? INSTANT : s);
const fi = (reduce: boolean) => (reduce ? INSTANT : FADES.base);
const ARROW_D = { right: "M4 12h14m-5-5 5 5-5 5", left: "M20 12H6m5-5-5 5 5 5", up: "M12 20V6m-5 5 5-5 5 5" } as const;
const Svg = ({ size = 14, sw = 2.5, d, extra }: { size?: number; sw?: number; d: string; extra?: ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{extra}<path d={d} /></svg>
);
const Img = ({ src, sizes }: { src: string; sizes: string }) => (
  <Image src={src} alt="" fill sizes={sizes} className={styles.photoImg} draggable={false} />
);
const Swap = ({ k, reduce, pop, className, children }: {
  k: string; reduce: boolean; pop?: boolean; className?: string; children: ReactNode;
}) => <AnimatePresence mode="popLayout" initial={false}>
  <motion.span key={k} className={className}
    initial={reduce ? false : pop ? { scale: 0.5, opacity: 0 } : { opacity: 0, y: 6 }}
    animate={pop ? { scale: 1, opacity: 1 } : { opacity: 1, y: 0 }} exit={pop ? { opacity: 0 } : { opacity: 0, y: -6 }}
    transition={sp(reduce, pop ? SPRINGS.bouncy : SPRINGS.snappy)}>{children}</motion.span>
</AnimatePresence>;
const Fold = ({ show, h = "auto", reduce, children }: {
  show: boolean; h?: number | "auto"; reduce: boolean; children: ReactNode;
}) => <motion.div initial={false} animate={{ height: show ? h : 0, opacity: show ? 1 : 0 }} className="overflow-hidden"
  transition={reduce ? INSTANT : { height: h === "auto" ? SPRINGS.gentle : SPRINGS.smooth, opacity: FADES.base }}>{children}</motion.div>;
function GhostFinger({ at, reduce, taps }: { at: Finger; reduce: boolean; taps: number }) {
  const mv = sp(reduce, SPRINGS.smooth);
  return <motion.span className={styles.finger} data-finger="" initial={false}
    animate={{ x: at?.x ?? 120, y: at?.y ?? 220, opacity: at ? 1 : 0, scale: at?.down ? 0.82 : 1 }}
    transition={{ x: mv, y: mv, scale: sp(reduce, SPRINGS.snappy), opacity: fi(reduce) }}>
    {!reduce && <AnimatePresence>{at?.down && !at.hold && <motion.span key={taps} className={styles.ripple}
      initial={{ opacity: 0.7, scale: 0.6 }} animate={{ opacity: 0, scale: 1.6 }} exit={{ opacity: 0 }}
      transition={{ scale: SPRINGS.smooth, opacity: FADES.base }} />}</AnimatePresence>}
    <AnimatePresence>{at?.hold && <motion.span key="hold" className={styles.holdRing}
      initial={reduce ? false : { opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0 }} transition={sp(reduce, SPRINGS.bouncy)} />}</AnimatePresence>
  </motion.span>;
}

type MiniCardState = {
  chip: string; tone?: "next" | "now" | "eaten"; eaten?: boolean;
  open?: boolean; amount?: string; removed?: boolean; lifted?: boolean; favorite?: boolean;
};
const IngRow = ({ name, amount, reduce, anim }: { name: string; amount: string; reduce: boolean; anim?: boolean }) => (
  <div className={styles.row}><span className={styles.rowName}>{name}</span><span className={styles.glyph}>−</span>
    {anim ? <Swap k={amount} reduce={reduce} className={styles.rowAmount}>{amount}</Swap>
      : <span className={styles.rowAmount}>{amount}</span>}
    <span className={styles.glyph}>+</span><span className={styles.glyph}>×</span></div>
);
function MiniMealCard({ state, reduce }: { state: MiniCardState; reduce: boolean }) {
  const press = sp(reduce, SPRINGS.snappy);
  return <motion.div className={`matte ${styles.card}`} initial={false} animate={{ scale: state.lifted ? 1.04 : 1 }} transition={press}>
    <Fold show={!state.open} reduce={reduce}>
      <div className={styles.photo}><Img src="/meal-art/rice-bowl.webp" sizes="240px" />
        <motion.span layout={!reduce} className={`matte-reset ${styles.chip}`} data-tone={state.tone ?? "next"} transition={press}>
          {state.tone === "eaten" && <Svg d="M5 12.5 10 17 19 7" />}<Swap k={state.chip} reduce={reduce}>{state.chip}</Swap></motion.span>
        <span className={`matte-reset ${styles.heart}`} data-on={state.favorite || undefined}>
          <Swap k={state.favorite ? "on" : "off"} reduce={reduce} pop className="flex">
            <TourIcon name={state.favorite ? "hearted" : "heart"} size={14} /></Swap></span>
      </div>
      <div className={styles.body}><span className={`font-display text-charcoal ${styles.title}`}>Chicken rice bowl</span>
        <span className={`kcal ${styles.kcal}`}>540 <span className="text-muted">kcal</span></span></div>
    </Fold>
    <Fold show={Boolean(state.open)} reduce={reduce}>
      <div className={styles.openHead}><span className={styles.dayThumb}><Img src="/meal-art/rice-bowl.webp" sizes="36px" /></span>
        <span className={styles.dayText}><span className={`font-display text-charcoal ${styles.dayTitle}`}>Chicken rice bowl</span>
          <span className={`text-muted ${styles.macros}`}><span className="kcal">540</span> kcal · P 42 · C 58 · F 14</span></span></div>
      <div className={`matte-reset ${styles.tray}`}>
        <IngRow name="Chicken" amount={state.amount ?? "150 g"} reduce={reduce} anim />
        <Fold show={!state.removed} h={28} reduce={reduce}><IngRow name="Rice" amount="1 cup" reduce={reduce} /></Fold>
        <div className={`${styles.search} text-muted`}><SearchIcon size={12} />&nbsp;Search to add</div></div>
    </Fold>
    <div className={styles.strip}>
      <span className={`${styles.zone} text-charcoal`} data-on={state.eaten || undefined} data-zone="eaten">
        <Swap k={state.eaten ? "on" : "off"} reduce={reduce} pop className="flex">
          <TourIcon name={state.eaten ? "checked" : "check"} /></Swap></span>
      <span className={`${styles.zone} text-charcoal`} data-zone="swap"><TourIcon name="swap" /></span>
      <motion.span className={`${styles.zone} text-charcoal`} data-zone="expand" initial={false}
        animate={{ rotate: state.open ? 180 : 0 }} transition={press}><TourIcon name="expand" /></motion.span></div>
  </motion.div>;
}
const MEET_BEATS = [700, 700, 700, 1100, 500, 1600] as const;
const MEET_ROWS = [
  ["8:00 AM", "Oats and berries", "/meal-art/oats-porridge.webp"],
  ["12:30 PM", "Chicken rice bowl", "/meal-art/rice-bowl.webp"],
  ["6:30 PM", "Salmon and potatoes", "/meal-art/salmon.webp"],
] as const;
function MeetDemo({ reduce }: { reduce: boolean }) {
  const beat = useDemoClock(MEET_BEATS, reduce, 5), ticked = beat >= 4;
  const finger: Finger = beat === 3 ? { x: 214, y: 26 } : beat === 4 ? { x: 214, y: 26, down: true } : null;
  return <div className={styles.rig} data-beat={beat}>
    <div className={styles.dayList}>{MEET_ROWS.map(([time, title, art], i) =>
      <motion.div key={time} className={`matte ${styles.dayRow}`} initial={false}
        animate={{ opacity: beat >= i ? 1 : 0, y: beat >= i ? 0 : 16 }}
        transition={reduce ? INSTANT : { y: SPRINGS.bouncy, opacity: FADES.base }}>
        <span className={styles.dayThumb}><Img src={art} sizes="36px" /></span>
        <span className={styles.dayText}><span className={`${styles.dayTime} text-muted`}>{time}</span>
          <span className={`${styles.dayTitle} text-charcoal`}>{title}</span></span>
        <span className={`${styles.tick} text-charcoal`} data-on={(i === 0 && ticked) || undefined}>
          {i === 0 && ticked && <Svg d="M5 12.5 10 17 19 7" />}</span></motion.div>)}</div>
    <motion.div className={styles.foods} initial={false} animate={{ opacity: beat >= 2 ? 1 : 0 }} transition={fi(reduce)}>
      <span className={styles.food}>Your foods</span><span className={styles.food}>Your targets</span></motion.div>
    <GhostFinger at={finger} reduce={reduce} taps={beat} /></div>;
}
const GLANCE_BEATS = [1300, 1300, 1300, 1300, 1300, 1300] as const;
const GLANCE = [
  ["Next · 12:30 PM", "next", [4, 4, 128, 30], "When: next, now or eaten", false],
  ["Now", "now", [4, 4, 56, 30], "Now is the meal to eat", false],
  ["Now", "now", [4, 58, 160, 36], "The meal and its calories", false],
  ["Now", "now", [202, 4, 34, 30], "The heart: a favorite meal", true],
  ["Now", "now", [2, 96, 236, 34], "Mark eaten · Swap · Expand", true],
  ["Eaten", "eaten", [4, 4, 72, 30], "Eaten, once you tick it off", true],
] as const;
function GlanceDemo({ reduce }: { reduce: boolean }) {
  const beat = useDemoClock(GLANCE_BEATS, reduce, 0), [chip, tone, [x, y, w, h], label, favorite] = GLANCE[beat];
  return <div className={styles.rig} data-beat={beat}>
    <MiniMealCard reduce={reduce} state={{ chip, tone, eaten: tone === "eaten", favorite }} />
    <motion.span className={styles.highlight} initial={false} style={{ top: 0, left: 0 }}
      animate={{ x, y, width: w, height: h }} transition={sp(reduce, SPRINGS.snappy)} />
    <Swap k={label} reduce={reduce} className={styles.callout}>{label}</Swap></div>;
}
const TAPS_BEATS = [800, 800, 900, 700, 700, 900, 700, 900, 700, 1700, 600] as const;
const TAPS_FINGER: Finger[] = [
  { x: 40, y: 114 }, { x: 40, y: 114, down: true }, { x: 40, y: 114, down: true }, { x: 200, y: 114 },
  { x: 200, y: 114, down: true }, { x: 198, y: 68 }, { x: 198, y: 68, down: true }, { x: 214, y: 96 },
  { x: 214, y: 96, down: true }, null, null,
];
function TapsDemo({ reduce }: { reduce: boolean }) {
  const beat = useDemoClock(TAPS_BEATS, reduce, 7), eaten = beat === 1, open = beat >= 4 && beat <= 9, removed = beat === 9;
  return <><div className={styles.rig} data-beat={beat}>
    <MiniMealCard reduce={reduce} state={{ chip: eaten ? "Eaten" : "Next · 12:30 PM",
      tone: eaten ? "eaten" : "next", eaten, open, amount: beat >= 6 && beat <= 9 ? "175 g" : "150 g", removed }} />
    <GhostFinger at={reduce ? null : (TAPS_FINGER[beat] ?? null)} reduce={reduce} taps={beat} /></div>
    <AnimatePresence>{removed && <motion.div key="undo" className={styles.undo}
      initial={reduce ? false : { opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 16 }} transition={sp(reduce, SPRINGS.bouncy)}>
      <span>Rice removed</span><span className={styles.undoAction}>Undo · 5 s</span></motion.div>}</AnimatePresence></>;
}
type Gesture = "right" | "left" | "hold";
const GESTURES: { id: Gesture; label: string; short: string; beats: readonly number[]; still: number }[] = [
  { id: "right", label: "Swipe right", short: "Right", beats: [600, 450, 1100, 900], still: 2 },
  { id: "left", label: "Swipe left", short: "Left", beats: [600, 450, 900, 1100, 900], still: 3 },
  { id: "hold", label: "Hold and drag", short: "Hold", beats: [600, 700, 700, 700, 900, 900], still: 4 },
];
function gesturePose(g: Gesture, beat: number): { x: number; y: number; lifted: boolean; chip: string; finger: Finger } {
  const x = g === "right" ? (beat === 2 ? 72 : 0) : g === "left" ? (beat === 2 ? -70 : beat === 3 ? -140 : 0) : 0;
  const y = g === "hold" ? (beat === 2 ? -10 : beat === 3 || beat === 4 ? -20 : 0) : 0;
  const lifted = g === "hold" && beat >= 1 && beat <= 4;
  const chip = g === "hold" && beat === 2 ? "Next · 12:15 PM"
    : g === "hold" && (beat === 3 || beat === 4) ? "Next · 12:00 PM" : "Next · 12:30 PM";
  const finger: Finger = g === "right" ? (beat === 0 ? { x: 70, y: 66 } : beat <= 2 ? { x: 70 + x, y: 66, down: true } : null)
    : g === "left" ? (beat === 0 ? { x: 180, y: 66 } : beat <= 3 ? { x: 180 + x, y: 66, down: true } : null)
      : beat === 0 ? { x: 120, y: 66 } : lifted ? { x: 120, y: 66 + y, down: true, hold: true } : null;
  return { x, y, lifted, chip, finger };
}
function GesturesDemo({ reduce }: { reduce: boolean }) {
  const [gesture, setGesture] = useState<Gesture>("right"), [picked, setPicked] = useState(false);
  const cur = GESTURES.find((g) => g.id === gesture)!, beat = useDemoClock(cur.beats, reduce, cur.still, gesture);
  useEffect(() => {
    if (reduce || picked) return;
    const ms = cur.beats.reduce((a, b) => a + b, 0);
    const t = setTimeout(() => setGesture((g) => GESTURES[(GESTURES.findIndex((x) => x.id === g) + 1) % GESTURES.length].id), ms);
    return () => clearTimeout(t);
  }, [cur, picked, reduce]);
  const { x, y, lifted, chip, finger } = gesturePose(gesture, beat);
  return <><div aria-hidden="true"><div className={styles.rig} data-beat={beat} data-gesture={gesture}>
    {gesture === "right" && <div className={`${styles.behind} ${styles.behindLeft}`}>
      <span className={`${styles.behindPill} ${styles.behindSwap}`}>Swap</span></div>}
    {gesture === "left" && <div className={`${styles.behind} ${styles.behindRight}`}>
      <motion.span className={`${styles.behindPill} ${styles.behindDelete}`} initial={false}
        animate={{ opacity: x <= -140 ? 1 : 0.4 }} transition={fi(reduce)}>Delete</motion.span>
      <span className={`${styles.behindPill} ${styles.behindClear}`}>Clear</span></div>}
    <motion.div initial={false} animate={{ x, y }} transition={sp(reduce, SPRINGS.smooth)}>
      <MiniMealCard reduce={reduce} state={{ chip, lifted }} /></motion.div>
    <GhostFinger at={finger} reduce={reduce} taps={beat} />
    {reduce && <span className={styles.arrow} style={{ transform: "translate(108px, 146px)" }}>
      <Svg size={24} sw={2.25} d={ARROW_D[gesture === "hold" ? "up" : gesture]} /></span>}</div></div>
    <div className={`matte-reset pill-in ${styles.gestureChips}`} role="group" aria-label="Gesture to show">
      {GESTURES.map((g) => <Chip key={g.id} selected={g.id === gesture} aria-label={g.label}
        onClick={() => { setPicked(true); setGesture(g.id); }}>{g.short}</Chip>)}</div></>;
}
const COACH_BEATS = [700, 500, 500, 600, 700, 1800, 600] as const;
const WORDS = ["Move", "Move lunch", "Move lunch to 1 PM"];
function CoachDemo({ reduce }: { reduce: boolean }) {
  const beat = useDemoClock(COACH_BEATS, reduce, 5), sent = beat >= 4 && beat <= 5, moved = beat === 5;
  return <><div className={styles.rig} data-beat={beat}>
    <MiniMealCard reduce={reduce} state={{ chip: moved ? "Next · 1:00 PM" : "Next · 12:30 PM" }} /></div>
    <AnimatePresence>{sent && <motion.div key="reply" className={`matte-reset ${styles.reply}`} data-section="coach"
      initial={reduce ? false : { opacity: 0, y: 12, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0 }} transition={sp(reduce, SPRINGS.bouncy)}>
      {moved ? "Done. Lunch is at 1:00 PM now." : "Moving lunch…"}</motion.div>}</AnimatePresence>
    <div className={styles.composer}><span className={styles.composerText}>
      {(beat >= 1 && beat <= 3 && WORDS[beat - 1]) || <span className={styles.composerHint}>{`Ask ${ASSISTANT_NAME}`}</span>}</span>
      <span className={styles.mic}>{!reduce && beat === 0 && <motion.span className={styles.micPulse}
        initial={{ opacity: 0.7, scale: 1 }} animate={{ opacity: 0, scale: 1.5 }} transition={SPRINGS.smooth} />}
        <Svg size={16} sw={2} d="M5 11a7 7 0 0 0 14 0M12 18v3" extra={<rect x="9" y="3" width="6" height="11" rx="3" />} /></span></div></>;
}
const DEMOS: Record<TourDemoKind, (p: { reduce: boolean }) => ReactNode> = {
  meet: MeetDemo, glance: GlanceDemo, taps: TapsDemo, gestures: GesturesDemo, coach: CoachDemo,
};
export default function TourDemo({ kind, reduce }: { kind: TourDemoKind; reduce: boolean }) {
  const View = DEMOS[kind];
  return <div className={styles.stage} data-demo={kind} data-still={reduce || undefined}>
    {kind === "gestures" ? <View reduce={reduce} /> : <div aria-hidden="true"><View reduce={reduce} /></div>}</div>;
}
