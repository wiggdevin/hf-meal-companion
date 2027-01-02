"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useCapabilities } from "@/components/CapabilitiesProvider";
import TabBar from "@/components/TabBar";
import { noteScreen } from "@/lib/feedback-client";
import "@/components/shared-modules";

const PRIMARY_ROUTES = ["/shop", "/train", "/community", "/body", "/foods", "/coach", "/routine", "/settings", "/week"] as const;
export const isPrimaryRoute = (pathname: string): boolean =>
  pathname === "/" || PRIMARY_ROUTES.some((r) => pathname === r || pathname.startsWith(`${r}/`));

export default function AppChrome() {
  const pathname = usePathname();
  const oura = useCapabilities().device?.ouraConfigured;
  useEffect(() => { noteScreen(pathname); }, [pathname]);
  useEffect(() => {
    if (!oura || !["/", "/train", "/body"].includes(pathname)) return;
    let live = true;
    let off: (() => void) | undefined;
    void import("@/lib/oura/visit").then(({ watchOuraVisits }) => {
      if (live) off = watchOuraVisits();
    }).catch(() => { /* The shell stays usable offline. */ });
    return () => { live = false; off?.(); };
  }, [pathname, oura]);
  return isPrimaryRoute(pathname) ? <TabBar /> : null;
}
