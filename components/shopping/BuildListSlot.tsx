"use client";

import type { ReactNode } from "react";
import BuildListCard from "@/components/shopping/BuildListCard";

/**
 * Where "Have Dash build my list" mounts inside Shopping (Blueprint §3.2). The open list's id is
 * not used: the build saves a list of its own.
 */
export type BuildListSlotProps = {
  periodId?: string | null;
  variant?: "default" | "hero";
  secondaryAction?: ReactNode;
};

export default function BuildListSlot({ variant = "default", secondaryAction }: BuildListSlotProps) {
  return <BuildListCard variant={variant} secondaryAction={secondaryAction} />;
}
