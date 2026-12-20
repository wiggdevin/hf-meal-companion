"use client";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { animate, motion, useMotionValue, useReducedMotionConfig, type AnimationPlaybackControls } from "motion/react";
import { SPRINGS, type SpringName } from "@/lib/design/motion";

export default function AutoHeight({ children, className, spring = "smooth" }: {
  children: ReactNode; className?: string; spring?: SpringName;
}) {
  const reduce = useReducedMotionConfig() ?? false, inner = useRef<HTMLDivElement | null>(null), height = useMotionValue(0);
  const [measured, setMeasured] = useState(false), [travelling, setTravelling] = useState(false);
  const springRef = useRef(spring), reduceRef = useRef(reduce);
  useLayoutEffect(() => { springRef.current = spring; reduceRef.current = reduce; }, [spring, reduce]);
  useLayoutEffect(() => {
    const el = inner.current; if (!el) return;
    let last = el.offsetHeight, running: AnimationPlaybackControls | null = null;
    height.jump(last); setMeasured(true);
    if (typeof ResizeObserver !== "function") return;
    const obs = new ResizeObserver(() => {
      const next = el.offsetHeight; if (next === last) return;
      const sudden = Math.abs(next - last) > 40; last = next;
      if (reduceRef.current || (!sudden && !running)) {
        running?.stop(); running = null; setTravelling(false); height.jump(next); return;
      }
      const velocity = height.getVelocity(); running?.stop(); setTravelling(true);
      running = animate(height, next, { ...SPRINGS[springRef.current], velocity,
        onComplete: () => { running = null; setTravelling(false); } });
    });
    obs.observe(el); return () => { obs.disconnect(); running?.stop(); };
  }, [height]);
  return <motion.div className={className} data-travelling={travelling || undefined}
    style={{ overflow: travelling ? "clip" : "visible", height: measured ? height : "auto" }}>
    <div ref={inner} className="flow-root">{children}</div></motion.div>;
}
