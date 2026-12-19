"use client";

import { motion, useReducedMotionConfig } from "motion/react";
import { INSTANT } from "@/lib/design/motion";
import { SproutFigure, type SproutPose } from "@/components/today/island/SproutFigure";

const BASE_SIZE = 168;
const SIZE_TRANSITION = { duration: 0.24, ease: [0.23, 1, 0.32, 1] as const };

export type OnboardingPose = SproutPose;

/** Transform-only scaling inside a fixed 168px box avoids layout thrashing on beat transitions. */
export default function SproutGuide({ pose, line, size = 96 }: { pose: OnboardingPose; line: string; size?: number }) {
  const reduce = useReducedMotionConfig() ?? false;
  return <span className="flex flex-col items-center">
    <span data-sprout-guide-size={size} className="inline-flex items-center justify-center" style={{ width: BASE_SIZE, height: BASE_SIZE }}>
      <motion.span className="inline-flex" style={{ transformOrigin: "50% 50%" }}
        initial={false} animate={{ scale: size / BASE_SIZE }} transition={reduce ? INSTANT : SIZE_TRANSITION}>
        <SproutFigure mood={pose} size={BASE_SIZE} priority />
      </motion.span>
    </span>
    <span aria-live="polite" className="sr-only">{line}</span>
  </span>;
}
