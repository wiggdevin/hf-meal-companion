"use client";
import type { ReactNode } from "react";
import BuildListCard from "@/components/shopping/BuildListCard";

export type BuildListSlotProps = { periodId?: string | null; variant?: "default" | "hero"; secondaryAction?: ReactNode };

export default function BuildListSlot({ variant = "default", secondaryAction }: BuildListSlotProps) {
  return <BuildListCard variant={variant} secondaryAction={secondaryAction} />;
}
