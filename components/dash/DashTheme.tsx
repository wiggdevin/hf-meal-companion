"use client";

import { useEffect, type ReactNode } from "react";
import { AppearanceContext, useStoredAppearance } from "./use-appearance";

export default function DashTheme({ children }: { children: ReactNode }) {
  const appearance = useStoredAppearance();
  const { look } = appearance;
  useEffect(() => {
    document.documentElement.dataset.look = look;
    return () => { delete document.documentElement.dataset.look; };
  }, [look]);
  return <AppearanceContext value={appearance}>{children}</AppearanceContext>;
}
