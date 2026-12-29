"use client";

import Notice from "@/components/ui/Notice";
import { loadStore } from "@/lib/store";

/** No source the app trusts certifies a food, so most foods stay unconfirmed. */
const UNCONFIRMED = "We can’t confirm halal or kosher for most foods yet, so they read “not verified”.";

/** `flags`: the choices on screen. Without them, the ones this phone has saved. */
export default function HalalKosherNote({ flags = loadStore().settings.dietPrefs?.flags, className }: {
  flags?: readonly string[]; className?: string;
}) {
  if (!Array.isArray(flags) || !flags.some((flag) => flag === "halal" || flag === "kosher")) return null;
  return <Notice tone="info" title="Halal and kosher" className={className}>{UNCONFIRMED} You can still log anything you eat.</Notice>;
}
