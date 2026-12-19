"use client";

import { motion, useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { spring } from "@/lib/design/motion";

/** Animates container height to match content on the smooth spring. */
export default function AutoHeight({ className = "", children }: { className?: string; children: ReactNode }) {
  const reduce = useReducedMotion(), inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | "auto">("auto");
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setHeight(el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return <motion.div data-auto-height className={`-m-1.5 overflow-hidden ${className}`.trim()} initial={false}
    animate={{ height }} transition={spring("smooth", reduce)}>
    <div ref={inner} className="p-1.5">{children}</div>
  </motion.div>;
}
