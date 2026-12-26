"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import TabBar from "@/components/TabBar";
import { noteScreen } from "@/lib/feedback-client";
import "@/components/shared-modules";

const PRIMARY_ROUTES = ["/shop", "/train", "/community", "/body", "/foods", "/coach", "/settings", "/week"] as const;
export const isPrimaryRoute = (pathname: string): boolean =>
  pathname === "/" || PRIMARY_ROUTES.some((r) => pathname === r || pathname.startsWith(`${r}/`));

export default function AppChrome() {
  const pathname = usePathname();
  useEffect(() => { noteScreen(pathname); }, [pathname]);
  return isPrimaryRoute(pathname) ? <TabBar /> : null;
}
