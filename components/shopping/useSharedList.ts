"use client";
import { useEffect, useRef } from "react";
import { getShoppingPeriod, shoppingGone, type ShoppingSnapshot } from "@/lib/shopping-client";

export const LOOK_EVERY_MS = 20_000;
/** The same rows, each as it was saved last, for the same people. */
const stateOf = ({ period, lines, purchaseWindows = [] }: ShoppingSnapshot) =>
  [`${period?.id}:${period?.revision}:${period?.shared}`, ...[...lines, ...purchaseWindows].map((r) => `${r.id}:${r.revision}`).sort()].join();

/** Somebody else shops from this list too, or can from now on, so the page looks from time to time whether it changed, or is gone for this person.
 * Without an answer nothing happens: the next tap says that there is no connection. */
export function useSharedList(id: string | null, shown: ShoppingSnapshot, onChange: () => void): void {
  const now = useRef({ shown, onChange });
  useEffect(() => { now.current = { shown, onChange }; });
  useEffect(() => {
    if (!id) return;
    let live = true;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const before = now.current.shown;
      void getShoppingPeriod(id).then((read) => {
        // The page itself read or changed the list meanwhile: that is newer, or the next look sees the rest.
        if (live && now.current.shown === before && stateOf(read) !== stateOf(before)) now.current.onChange();
      }, (cause) => { if (live && shoppingGone(cause)) now.current.onChange(); });
    }, LOOK_EVERY_MS);
    return () => { live = false; clearInterval(timer); };
  }, [id]);
}
