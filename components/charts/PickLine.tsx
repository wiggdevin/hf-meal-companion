"use client";

import { useRef, type MouseEvent } from "react";
import { motion, useReducedMotion } from "motion/react";
import Sparkline from "@/components/Sparkline";
import { fade } from "@/lib/design/motion";

/** A Sparkline that answers for one point: a tap, a slide of the finger or the arrow keys pick it. `said` has the words for each point. A long line
 * has too many days for a button each, so the whole line is one control. */
export default function PickLine({ points, said, label, span, ends, stroke, picked, onPick, width, height }: {
  points: (number | null)[]; said: string[]; label: string; span: string; ends: [first: string, last: string]; stroke: string;
  picked: number | null; onPick: (index: number | null) => void; width?: number; height?: number;
}) {
  const reduce = useReducedMotion(), last = points.length - 1, at = picked ?? points.findLastIndex((p) => p !== null);
  const before = useRef(picked);
  const pick = (index: number) => onPick(Math.max(0, Math.min(last, index)));
  const keys: Record<string, number> = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, Home: 0, End: last };
  const point = (e: MouseEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect(); if (box.width <= 0) return;
    e.currentTarget.focus({ preventScroll: true }); // Not every phone does this by itself, and leaving the line is what ends the pick.
    pick(Math.round(((e.clientX - box.left) / box.width) * last));
  };
  return <div className="flex flex-col gap-1">
    <div role="slider" tabIndex={0} aria-label={`${label}, ${span}`} aria-orientation="horizontal" aria-valuemin={1} aria-valuemax={last + 1}
      aria-valuenow={at + 1} aria-valuetext={said[at]} className="flex min-h-11 cursor-pointer touch-pan-y select-none items-center rounded-[12px]"
      onPointerDown={() => { before.current = picked; }} onPointerCancel={() => onPick(before.current)} // The finger scrolls the page after all.
      onClick={point} onPointerMove={(e) => { if (e.buttons === 1) point(e); }} onBlur={() => onPick(null)}
      onKeyDown={(e) => { if (e.key in keys) { e.preventDefault(); pick(keys[e.key]); } }}>
      <motion.div key={span} className="w-full" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={fade("base", reduce)}>
        <Sparkline points={points} stroke={stroke} width={width} height={height} label={label} mark={picked} className="block h-auto w-full" />
      </motion.div>
    </div>
    <p className="m-0 flex justify-between gap-2 text-tiny font-normal text-muted"><span>{ends[0]}</span><span>{ends[1]}</span></p>
  </div>;
}
