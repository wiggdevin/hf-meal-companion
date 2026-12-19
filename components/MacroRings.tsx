"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import WaterDial from "@/components/WaterDial";
import { MacroLine } from "@/components/nutrition/MacroText";
import { arc, excessProgress, tracer } from "@/lib/gauge";
import { selectionHaptic } from "@/lib/haptics";
import { balanceBound, withBound } from "@/lib/nutrition-display";
import { LONG_PRESS_MS, PRESS_SLOP_PX } from "@/lib/today/presentation";
import { cupsFromDrag, MAX_CUPS, PX_PER_CUP } from "@/lib/today/water-gesture";
import type { Macros } from "@/lib/types";
import { formatWater, formatWaterOf, waterValue, type WaterUnit } from "@/lib/water-units";

type GaugeSpec = { key: keyof Macros | "water"; label: string; unit: string; from: string; to: string };
type Geo = { size: number; arcR: number; stroke: number; dotR: number; numeralSize: number; unitGap: number };
const CALORIES: GaugeSpec = { key: "kcal", label: "Calories", unit: " kcal", from: "var(--color-gauge-calories)", to: "var(--color-gauge-calories-end)" };
const MINIS: GaugeSpec[] = [
  { key: "protein", label: "Protein", unit: " g", from: "var(--color-gauge-protein)", to: "var(--color-gauge-protein-end)" },
  { key: "carbs", label: "Carbs", unit: " g", from: "var(--color-gauge-carbs)", to: "var(--color-gauge-carbs-end)" },
  { key: "fat", label: "Fat", unit: " g", from: "var(--color-gauge-fat)", to: "var(--color-gauge-fat-end)" },
];
const WATER: GaugeSpec = { key: "water", label: "Water", unit: " cups", from: "var(--color-gauge-water)", to: "var(--color-gauge-water-end)" };
export const LEFT_DIALS: GaugeSpec[] = [MINIS[1], WATER];
export const RIGHT_DIALS: GaugeSpec[] = [MINIS[0], MINIS[2]];
const DRAW_EASE = [0.16, 1, 0.3, 1] as const, DRAW_SECONDS = 1.2, COUNT_SECONDS = 0.6;
const EYEBROW = "font-medium uppercase text-muted";
const HERO: Geo = { size: 160, arcR: 70, stroke: 6, dotR: 3, numeralSize: 32, unitGap: 6 };
const MINI: Geo = { size: 64, arcR: 28, stroke: 4, dotR: 2.5, numeralSize: 18, unitGap: 1 };
const fmt = (n: number) => Math.round(n).toLocaleString("en-US");

function WaterSteps({ cups, onSetCups, label, unit = "cups" }: { cups: number; onSetCups: (cups: number) => void; unit?: WaterUnit; label?: ReactNode }) {
  const step1 = unit === "cups" ? null : formatWater(1, unit);
  const stepBtn = (dir: -1 | 1) => (
    <button type="button" onClick={() => onSetCups(cupsFromDrag(cups, dir * PX_PER_CUP))}
      disabled={dir < 0 ? cups <= 0 : cups >= MAX_CUPS}
      aria-label={dir < 0 ? (step1 ? `${step1} less water` : "One less cup of water") : (step1 ? `${step1} more water` : "One more cup of water")}
      className="tap flex h-11 w-11 items-center justify-center disabled:opacity-40">
      <span aria-hidden="true" className="flex h-7 w-7 items-center justify-center rounded-full border border-hairline text-[16px] leading-none text-graphite">
        {dir < 0 ? "−" : "+"}
      </span>
    </button>
  );
  if (label !== undefined) return <div role="group" aria-label="Water" className="flex items-center justify-center gap-1 text-xs">{stepBtn(-1)}<span className="tabular-nums">{label}</span>{stepBtn(1)}</div>;
  return <div className="relative h-11 w-full"><div className="absolute left-1/2 top-0 flex -translate-x-1/2 items-center">{stepBtn(-1)}{stepBtn(1)}</div></div>;
}
function useLongPress(onLongPress: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null), start = useRef<{ x: number; y: number } | null>(null);
  const latest = useRef(onLongPress);
  useEffect(() => { latest.current = onLongPress; });
  const clear = () => { if (timer.current !== null) clearTimeout(timer.current); timer.current = null; start.current = null; };
  useEffect(() => clear, []);
  return {
    onPointerDown(e: React.PointerEvent) {
      if ((e.target instanceof Element && e.target.closest("button")) || (e.pointerType === "mouse" && e.button !== 0)) return;
      clear(); start.current = { x: e.clientX, y: e.clientY };
      timer.current = setTimeout(() => { timer.current = null; start.current = null; selectionHaptic(); latest.current(); }, LONG_PRESS_MS);
    },
    onPointerMove(e: React.PointerEvent) { if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > PRESS_SLOP_PX) clear(); },
    onPointerUp: clear, onPointerCancel: clear, onPointerLeave: clear, onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
}
function Numeral({ value, numeralSize }: { value: number; numeralSize: number }) {
  const reduceMotion = useReducedMotion(), count = useMotionValue(value), text = useTransform(count, fmt), first = useRef(true);
  useEffect(() => {
    const fromZero = first.current; first.current = false;
    if (reduceMotion) { count.set(value); return; }
    if (fromZero) count.set(0);
    const controls = animate(count, value, { duration: fromZero ? DRAW_SECONDS : COUNT_SECONDS, ease: DRAW_EASE });
    return () => controls.stop();
  }, [count, value, reduceMotion]);
  return <motion.span className="tabular-nums text-[length:var(--numeral-size)] font-normal tracking-display-lg leading-none text-charcoal"
    style={{ "--numeral-size": `${numeralSize}px` } as React.CSSProperties}>{text}</motion.span>;
}
function Gauge({ spec, consumed, target, compact = false, geo }: { spec: GaugeSpec; consumed: number; target: number; geo: Geo; compact?: boolean }) {
  const uid = useId().replace(/:/g, ""), c = geo.size / 2, pct = target > 0 ? Math.min(1, consumed / target) : 0;
  const { circumference, dashoffset } = arc(geo.arcR, pct), excess = excessProgress(consumed, target);
  const { dashoffset: excessOffset } = arc(geo.arcR, excess), dot = tracer(c, c, geo.arcR, excess > 0 ? excess : pct);
  const reduceMotion = useReducedMotion(), duration = reduceMotion ? 0 : DRAW_SECONDS;
  const ariaLabel = target > 0
    ? `${spec.label}: ${fmt(consumed)} of ${fmt(target)}${spec.unit}${excess > 0 ? `, ${fmt(consumed - target)}${spec.unit} over` : ""}`
    : `${spec.label}: ${fmt(consumed)}${spec.unit}`;
  const arcProps = { cx: c, cy: c, r: geo.arcR, fill: "none", strokeWidth: geo.stroke, strokeLinecap: "round" as const,
    strokeDasharray: circumference, transform: `rotate(-90 ${c} ${c})`, initial: { strokeDashoffset: circumference }, transition: { duration, ease: DRAW_EASE } };
  return (
    <div className={compact ? "relative h-14 w-14 min-[380px]:h-16 min-[380px]:w-16" : "relative h-[130px] w-[130px] min-[360px]:h-40 min-[360px]:w-40"}>
      <svg width={geo.size} height={geo.size} viewBox={`0 0 ${geo.size} ${geo.size}`} className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
        <defs><linearGradient id={`ga-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stopColor={spec.from} /><stop offset="100%" stopColor={spec.to} /></linearGradient></defs>
        <circle cx={c} cy={c} r={geo.arcR} fill="none" stroke="rgba(0,0,0,0.05)" strokeWidth={geo.stroke} />
        <motion.circle {...arcProps} stroke={`url(#ga-${uid})`} animate={{ strokeDashoffset: dashoffset }} />
        {excess > 0 && <motion.circle {...arcProps} data-excess-arc={spec.key} stroke="var(--color-alert)" animate={{ strokeDashoffset: excessOffset }} />}
        <motion.circle data-excess-dot={excess > 0 ? spec.key : undefined} cx={dot.x} cy={dot.y} r={geo.dotR}
          fill={excess > 0 ? "var(--color-alert)" : spec.from} initial={{ opacity: 0 }} animate={{ opacity: 1 }}
          transition={{ duration: reduceMotion ? 0 : 0.3, delay: duration }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center" style={{ gap: geo.unitGap }} role="img" aria-label={ariaLabel}>
        <Numeral value={consumed} numeralSize={geo.numeralSize} />
        {!compact && <span className={`tabular-nums ${EYEBROW} text-[length:var(--unit-size)] tracking-wider`}
          style={{ "--unit-size": "10px" } as React.CSSProperties}>of {fmt(target)}{spec.unit}</span>}
      </div>
    </div>
  );
}

export default function MacroRings({ targets, consumed, water, onAddCup, onSetCups, partial = false }: {
  targets: Macros | null; consumed: Macros; partial?: boolean;
  water?: { cups: number; goal: number; unit?: WaterUnit }; onAddCup?: () => void; onSetCups?: (cups: number) => void;
}) {
  const [detailOpen, setDetailOpen] = useState(true), detailId = useId();
  const longPress = useLongPress(() => setDetailOpen((open) => !open));
  if (!targets) {
    return (
      <section className="shell" aria-label="Today's progress"><div className="surface overflow-hidden"><div className="flex flex-col gap-2 p-5">
        <h2 className="m-0 text-heading-sm font-medium text-charcoal">Finish your profile</h2>
        <p className="m-0 text-caption text-muted">Add your details to get daily targets.</p>
        <a href="/settings" className="tap mt-1 flex min-h-11 items-center self-start text-caption text-charcoal">Profile</a>
      </div></div></section>
    );
  }
  const unit = water?.unit ?? "cups", waterSpec: GaugeSpec = { ...WATER, unit: ` ${unit}` };
  const valueOf = (s: GaugeSpec): [number, number] =>
    s.key === "water" ? [waterValue(water?.cups ?? 0, unit), waterValue(water?.goal ?? 0, unit)] : [consumed[s.key], targets[s.key]];
  const kcalLeft = Math.max(0, Math.round(targets.kcal - consumed.kcal));
  const proteinLeft = Math.max(0, Math.round(targets.protein - consumed.protein));
  const done = kcalLeft === 0 && proteinLeft === 0;
  const over = [CALORIES, ...MINIS, waterSpec].flatMap((s) => {
    const [val, tgt] = valueOf(s);
    return tgt > 0 && val > tgt ? [`${s.label} ${withBound(`${fmt(val - tgt)}${s.unit}`, balanceBound(partial && s.key !== "water", true))} over`] : [];
  });
  const column = (specs: GaugeSpec[]) => (
    <div className="flex shrink-0 flex-col items-center gap-2">
      {specs.map((plain) => {
        const spec = plain.key === "water" ? waterSpec : plain, [value, target] = valueOf(spec);
        const dial = <div key={spec.key} className="flex shrink-0 flex-col items-center gap-1">
          <Gauge spec={spec} consumed={value} target={target} geo={MINI} compact />
          <div className="flex flex-col items-center">
            <span className={`${EYEBROW} text-tiny tracking-wider`}>{spec.label}</span>
            <span className="tabular-nums text-tiny text-muted">{target > 0 ? `of ${fmt(target)}${spec.unit}` : spec.unit.trim()}</span>
          </div>
        </div>;
        return spec.key === "water" && water && onAddCup && onSetCups
          ? <div key={spec.key} className="flex shrink-0 flex-col items-center">
              <WaterDial cups={water.cups} goal={water.goal} unit={unit} onAddCup={onAddCup} onSetCups={onSetCups}>{dial}</WaterDial>
              <WaterSteps cups={water.cups} unit={unit} onSetCups={onSetCups} />
            </div>
          : dial;
      })}
    </div>
  );
  return (
    <section className="shell" aria-label="Today's progress"><div className="surface overflow-hidden"><div className="p-3">
      {detailOpen && <div id={detailId} className="flex items-center justify-center gap-2 min-[380px]:gap-4">
        {column(LEFT_DIALS)}
        <div className="flex shrink-0 flex-col items-center gap-1">
          <Gauge spec={CALORIES} consumed={consumed.kcal} target={targets.kcal} geo={HERO} />
          <span className={`${EYEBROW} text-tiny tracking-widest`}>Calories</span>
        </div>
        {column(RIGHT_DIALS)}
      </div>}
      {!detailOpen && water && onSetCups && <WaterSteps cups={water.cups} unit={unit} onSetCups={onSetCups}
        label={<><span className="text-muted">Water </span>{water.goal > 0 ? formatWaterOf(water.cups, water.goal, unit) : formatWater(water.cups, unit)}</>} />}
      <div className="mt-3 border-t border-hairline pt-3 text-center text-xs">
        <div data-macro-summary {...longPress} className="relative flex min-h-11 select-none items-center justify-center px-11 [-webkit-touch-callout:none]">
          <span role="status">
            {over.length > 0 ? <span className="text-alert">{over.join(" · ")}</span>
              : done ? <span>Calories and protein done for today.</span>
                : <><span className="text-muted">Still to eat </span><span className="tabular-nums">
                    <MacroLine label="word" only={["kcal", "protein"]} bound={balanceBound(partial, false)}
                      values={{ kcal: kcalLeft, protein: proteinLeft, carbs: null, fat: null }} />
                  </span></>}
          </span>
          <button type="button" aria-label="Macro detail" aria-expanded={detailOpen} aria-controls={detailOpen ? detailId : undefined}
            onClick={() => setDetailOpen((open) => !open)}
            className="tap absolute inset-y-0 right-0 my-auto flex h-11 w-11 items-center justify-center rounded-full text-muted focus-visible:outline-2 focus-visible:outline-primary">
            <span aria-hidden="true" data-chevrons={detailOpen ? "up" : "down"} className="macro-chevrons">
              <span data-chevron className="macro-chevron" /><span data-chevron className="macro-chevron" /><span data-chevron className="macro-chevron" />
            </span>
          </button>
        </div>
      </div>
    </div></div></section>
  );
}
