"use client";
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useIsPresent } from "motion/react";
import Sheet, { SheetTakesFocus, useSheetPresentation } from "@/components/Sheet";
import Notice from "@/components/ui/Notice";

export const SLOW_OPEN_MS = 500, PRELOAD_AFTER_MS = 1500;
type Loader<P> = () => Promise<{ default: ComponentType<P> }>;
type Preloadable = { preload: () => Promise<void> };

export function lazySheet<P extends { onClose: () => void }>(load: Loader<P>, title: string): ComponentType<P> & Preloadable {
  let loaded: ComponentType<P> | null = null, pending: Promise<void> | null = null;
  const preload = () => (pending ??= load().then((m) => { loaded = m.default; }, (e: unknown) => { pending = null; throw e; }));
  function LazySheet(props: P) {
    const [Content, setContent] = useState(() => loaded), kind = useSheetPresentation(), inCard = kind === "attached" || kind === "inset";
    const [wait, setWait] = useState<"quiet" | "opening" | "failed" | "again">(inCard ? "opening" : "quiet");
    const present = useIsPresent(), loading = present && !Content && wait !== "failed";
    const takesFocus = useRef(true), waiting = useRef<HTMLDivElement>(null);
    const [opener] = useState(() => (typeof document === "undefined" ? null : document.activeElement));
    useEffect(() => {
      if (!loading) return;
      let live = true;
      const look = () => {
        const focused = document.activeElement;
        const sheet = waiting.current?.closest('[role="dialog"], [data-attached-sheet], [data-inset-sheet]');
        takesFocus.current = !focused || focused === document.body || (sheet ? sheet.contains(focused) : focused === opener);
      };
      const slow = setTimeout(() => { look(); setWait((w) => (w === "quiet" ? "opening" : w)); }, SLOW_OPEN_MS);
      preload().then(() => { if (live) { look(); setContent(() => loaded); } }, () => { if (live) { look(); setWait("failed"); } });
      return () => { live = false; clearTimeout(slow); };
    }, [loading, opener]);
    useEffect(() => { takesFocus.current = true; }, [Content, wait]);
    if (Content) return <SheetTakesFocus.Provider value={takesFocus}><Content {...props} /></SheetTakesFocus.Provider>;
    if (wait === "quiet") return null;
    return <SheetTakesFocus.Provider value={takesFocus}><Sheet title={title} onClose={props.onClose}><div ref={waiting}>
      {wait === "opening" ? <p role="status" className="m-0 text-caption text-muted">Opening…</p>
        : <Notice tone="error" title="This did not open."
          action={{ label: wait === "again" ? "Trying again…" : "Try again", onClick: () => setWait("again") }}>
          Check your connection. The rest of the page still works.</Notice>}
    </div></Sheet></SheetTakesFocus.Provider>;
  }
  return Object.assign(LazySheet, { preload });
}
export function useIdlePreload(parts: readonly Preloadable[]) {
  useEffect(() => {
    const run = () => { for (const p of parts) p.preload().catch(() => {}); };
    const timer = setTimeout(run, PRELOAD_AFTER_MS); window.addEventListener("online", run);
    return () => { clearTimeout(timer); window.removeEventListener("online", run); };
  }, [parts]);
}
