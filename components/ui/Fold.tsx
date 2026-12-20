"use client";
import type { ReactNode } from "react";
import { motion, useIsPresent, useReducedMotionConfig } from "motion/react";
import { INSTANT, MORPH } from "@/lib/design/motion";

export default function Fold({ children, className = "" }: { children: ReactNode; className?: string }) {
  const reduce = useReducedMotionConfig() ?? false, present = useIsPresent();
  return <motion.div data-fold="" inert={!present} aria-hidden={present ? undefined : true} className={`overflow-clip ${className}`.trim()}
    initial={reduce ? false : { height: 0 }} animate={{ height: "auto" }} exit={{ height: 0, transition: reduce ? INSTANT : MORPH.frame }}
    transition={reduce ? INSTANT : MORPH.frame}>
    <motion.div initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1, transition: reduce ? INSTANT : MORPH.contentIn }}
      exit={{ opacity: 0, transition: reduce ? INSTANT : MORPH.contentOut }}>{children}</motion.div>
  </motion.div>;
}
