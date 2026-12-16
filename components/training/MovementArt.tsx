"use client";

import type { CSSProperties } from "react";
import { movementArtSrc } from "@/lib/training/movement-guide";

export type MovementArtProps = {
  exercise: string;
  size?: "sm" | "md" | "lg" | "stage";
  decorative?: boolean;
  className?: string;
};

const SIZE_CLASS: Record<NonNullable<MovementArtProps["size"]>, string> = {
  sm: "train-art-sm",
  md: "train-art-md",
  lg: "train-art-lg",
  stage: "train-art-stage",
};

/**
 * Renders local single-color movement art through `.art-mask` so one SVG set inherits the active
 * JADOS look's ink color automatically. Guaranteed fallback; zero external URLs or banned inline styles.
 */
export default function MovementArt({ exercise, size = "md", decorative = false, className = "" }: MovementArtProps) {
  const src = movementArtSrc(exercise);
  const maskStyle = { "--art": `url("${src}")` } as CSSProperties;
  return (
    <span
      className={`art-mask ${SIZE_CLASS[size]} ${className}`.trim()}
      style={maskStyle}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : `${exercise} movement illustration`}
      aria-hidden={decorative ? true : undefined}
    />
  );
}
