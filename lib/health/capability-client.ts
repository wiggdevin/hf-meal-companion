"use client";
// React hook for tri-state body capability; skips probing on /sign-in and avoids SSR hydration mismatch.
import { useEffect, useLayoutEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { probeBodyCapability, readBodyCapability, type BodyCapability } from "@/lib/health/capability";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;
export const shouldProbeBody = (pathname: string | null): boolean => pathname !== "/sign-in";

export function useBodyCapability(): BodyCapability {
  const mayProbe = shouldProbeBody(usePathname());
  const [capability, setCapability] = useState<BodyCapability>("unknown"); // match SSR render

  useIsomorphicLayoutEffect(() => {
    if (!mayProbe) return;
    const cached = readBodyCapability();
    if (cached !== "unknown") setCapability(cached);
  }, [mayProbe]);

  useEffect(() => {
    if (!mayProbe) return;
    let live = true;
    void Promise.resolve()
      .then(() => { const c = readBodyCapability(); return c !== "unknown" ? c : probeBodyCapability(); })
      .then((next) => { if (live) setCapability(next); });
    return () => { live = false; };
  }, [mayProbe]);

  return capability;
}
