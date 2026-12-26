"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClasses } from "@/components/ui/Button";

/** A link that looks like the app's button, for pages that render on the server. `reload` loads the page from the start. */
export default function LinkButton({ href, primary, reload, children }: {
  href: string; primary?: boolean; reload?: boolean; children: ReactNode;
}) {
  const className = buttonClasses({ variant: primary ? "primary" : "secondary", block: true });
  return reload ? <a href={href} className={className}>{children}</a> : <Link href={href} className={className}>{children}</Link>;
}
