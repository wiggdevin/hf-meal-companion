"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { sectionFor } from "@/lib/design/section";

export default function SectionHue() {
  const pathname = usePathname();
  useEffect(() => { document.documentElement.dataset.section = sectionFor(pathname); }, [pathname]);
  return null;
}
