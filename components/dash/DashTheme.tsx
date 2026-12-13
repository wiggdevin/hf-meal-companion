"use client";

import { useEffect, type ReactNode } from "react";
import { onAccountGone } from "@/lib/device/account";
import { clearCoachDockText } from "@/components/coach/use-dock-submit";
import { AppearanceContext, useStoredAppearance } from "./use-appearance";

export default function DashTheme({ children }: { children: ReactNode }) {
  const appearance = useStoredAppearance();
  const { look } = appearance;
  useEffect(() => onAccountGone(clearCoachDockText), []);
  useEffect(() => {
    document.documentElement.dataset.look = look;
    window.jadasNative?.setLook?.(look);
    return () => { document.documentElement.dataset.look = "c"; };
  }, [look]);
  return <AppearanceContext value={appearance}>{children}</AppearanceContext>;
}
