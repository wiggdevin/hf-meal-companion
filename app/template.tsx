"use client";
import { useEffect, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { SPRINGS } from "@/lib/design/motion";

let settled = false;

export default function Template({ children }: { children: ReactNode }) {
  const reduce = useReducedMotion();
  useEffect(() => { settled = true; }, []);
  return (
    <motion.div initial={settled && !reduce ? { opacity: 0, y: 12 } : false} animate={{ opacity: 1, y: 0 }}
      transition={reduce ? { duration: 0 } : { ...SPRINGS.smooth, opacity: { duration: 0.28, ease: [0.16, 1, 0.3, 1] } }}>
      {children}
    </motion.div>
  );
}
