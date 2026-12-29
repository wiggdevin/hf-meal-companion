"use client";

import Notice from "@/components/ui/Notice";
import { loadStore } from "@/lib/store";

/** No food is certified from a source the app trusts, so only a product search in Shop clears any (by name or plain food). */
const UNCONFIRMED = "We can’t confirm halal or kosher for most foods yet, so they read “not verified”.";
const IN_SHOP = "In Shop, a product whose name says it is halal or kosher, or a plain food such as vegetables, can still be cleared.";

/** `flags`: the choices on screen. Without them, the ones this phone has saved. `shop`: also say what can pass there. */
export default function HalalKosherNote({ flags = loadStore().settings.dietPrefs?.flags, shop = false, className }: {
  flags?: readonly string[]; shop?: boolean; className?: string;
}) {
  if (!Array.isArray(flags) || !flags.some((flag) => flag === "halal" || flag === "kosher")) return null;
  return <Notice tone="info" title="Halal and kosher" className={className}>{UNCONFIRMED} {shop && `${IN_SHOP} `}You can still log anything you eat.</Notice>;
}
