"use client";

import type { ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotionConfig } from "motion/react";
import AutoHeight from "@/components/ui/AutoHeight";
import { fade } from "@/lib/design/motion";

export default function Reveal({ id, open, children }: { id?: string; open: boolean; children: ReactNode }) {
  const reduce = useReducedMotionConfig() ?? false;
  return <AutoHeight>
    <AnimatePresence initial={false}>
      {open && <motion.div key="reveal" id={id} initial={{ opacity: 0 }} animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: fade("quick", reduce) }} transition={fade("base", reduce)}>{children}</motion.div>}
    </AnimatePresence>
  </AutoHeight>;
}
