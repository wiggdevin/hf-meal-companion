"use client";
import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

const never = () => () => {};
/** Draws a sheet or a notice over the page from wherever it is opened. Inside a card or a closed row it would be cut off. */
export default function OnPage({ children }: { children: ReactNode }) {
  const onPhone = useSyncExternalStore(never, () => true, () => false);
  return onPhone ? createPortal(children, document.body) : null;
}
