"use client";
import { createContext, use, useId, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import OnPage from "./OnPage";

/** True while a sheet is open over the settings page. */
export const SheetOpen = createContext(false);

let waiting: readonly string[] = [];
const listeners = new Set<() => void>();
const change = (next: readonly string[]) => { waiting = next; listeners.forEach((tell) => tell()); };
const subscribe = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };

/**
 * The notices of all sections sit in the same place on the screen, so only one is drawn: the newest. An older one that
 * nobody closed shows again after it. All of them wait while a sheet is open.
 */
export default function NoticeTurn({ message, children }: { message: string | null | undefined; children: ReactNode }) {
  const id = useId(), covered = use(SheetOpen);
  const newest = useSyncExternalStore(subscribe, () => waiting.at(-1), () => undefined);
  useLayoutEffect(() => {
    if (!message) return;
    change([...waiting, id]);
    return () => change(waiting.filter((other) => other !== id));
  }, [id, message]);
  return message && newest === id && !covered ? <OnPage>{children}</OnPage> : null;
}
