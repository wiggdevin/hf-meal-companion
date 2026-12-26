"use client";

import { useEffect, type ReactNode } from "react";
import { onAccountGone } from "@/lib/device/account";
import { clearCoachDockText } from "@/components/coach/use-dock-submit";
import { clearUnsent } from "@/components/dock/unsent";
import { AppearanceContext, useStoredAppearance } from "./use-appearance";

export default function DashTheme({ children }: { children: ReactNode }) {
  const appearance = useStoredAppearance();
  useEffect(() => onAccountGone(() => { clearCoachDockText(); clearUnsent(); }), []);
  useEffect(() => {
    document.documentElement.dataset.look = appearance.look;
    window.jadasNative?.setLook?.(appearance.look);
    return () => { document.documentElement.dataset.look = "c"; };
  }, [appearance.look]);
  return <AppearanceContext value={appearance}>{children}</AppearanceContext>;
}
