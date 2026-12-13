"use client";
/**
 * A sheet whose code is fetched on its own, so the page does not carry it. `next/dynamic` does not
 * fit here: it suspends the page while the code loads, and it keeps a failed load for good and
 * throws it into the page. Here:
 *
 *   - code that is already on the phone renders in the same commit as the tap (no flash, and the
 *     sheet takes focus itself, as it always did); `useIdlePreload` fetches it ahead;
 *   - a tap that comes first waits with nothing on screen, then says "Opening…" in a normal sheet;
 *     inside a meal card it says so at once, because the card has already made room for the flow;
 *   - a load that fails says so in that sheet, with a way to try again and a way out;
 *   - code that comes after the sheet was closed is not rendered, also while the sheet is still on its
 *     way out, and a sheet that comes late does not take focus from where the person has moved it.
 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useIsPresent } from "motion/react";
import Sheet, { SheetTakesFocus, useSheetPresentation } from "@/components/Sheet";
import Notice from "@/components/ui/Notice";

/** How long a tap may wait before the sheet says it is opening. */
export const SLOW_OPEN_MS = 500;
/** How long after the page is up its sheets are fetched ahead. Safari has no idle callback. */
export const PRELOAD_AFTER_MS = 1500;

type Loader<P> = () => Promise<{ default: ComponentType<P> }>;
type Preloadable = { preload: () => Promise<void> };

/** Loads once. A failed load is forgotten, so the next call asks the network again. */
function loadOnce<P>(load: Loader<P>) {
  let loaded: ComponentType<P> | null = null;
  let pending: Promise<void> | null = null;
  return {
    get: () => loaded,
    preload: () => pending ??= load().then(
      (module) => { loaded = module.default; },
      (error: unknown) => { pending = null; throw error; },
    ),
  };
}

/** `title` names the sheet only while its own code is missing. */
export function lazySheet<P extends { onClose: () => void }>(load: Loader<P>, title: string): ComponentType<P> & Preloadable {
  const code = loadOnce(load);

  function LazySheet(props: P) {
    const [Content, setContent] = useState(code.get);
    const inCard = useSheetPresentation() !== "modal";
    const [wait, setWait] = useState<"quiet" | "opening" | "failed" | "again">(inCard ? "opening" : "quiet");
    const present = useIsPresent();
    const loading = present && !Content && wait !== "failed";
    const takesFocus = useRef(true);
    const waiting = useRef<HTMLDivElement>(null);
    const [opener] = useState(() => typeof document === "undefined" ? null : document.activeElement);

    useEffect(() => {
      if (!loading) return;
      let live = true;
      /** Focus is free, still in the sheet that says it is opening, or, before that one, on the button tapped. */
      const look = () => {
        const focused = document.activeElement;
        const sheet = waiting.current?.closest('[role="dialog"], [data-attached-sheet], [data-inset-sheet]');
        takesFocus.current = !focused || focused === document.body
          || (sheet ? sheet.contains(focused) : focused === opener);
      };
      const slow = setTimeout(() => { look(); setWait((now) => now === "quiet" ? "opening" : now); }, SLOW_OPEN_MS);
      code.preload().then(
        () => { if (live) { look(); setContent(code.get); } },
        () => { if (live) { look(); setWait("failed"); } },
      );
      return () => { live = false; clearTimeout(slow); };
    }, [loading, opener]);
    // Only the sheet that came late is held back: one opened from inside it takes focus as ever.
    useEffect(() => { takesFocus.current = true; }, [Content, wait]);

    if (Content) return <SheetTakesFocus.Provider value={takesFocus}><Content {...props} /></SheetTakesFocus.Provider>;
    if (wait === "quiet") return null;
    return <SheetTakesFocus.Provider value={takesFocus}><Sheet title={title} onClose={props.onClose}><div ref={waiting}>
      {wait === "opening" ? <p role="status" className="m-0 text-caption text-muted">Opening…</p> :
        // The button stays while it tries again, so focus has somewhere to be.
        <Notice tone="error" title="This did not open."
          action={{ label: wait === "again" ? "Trying again…" : "Try again", onClick: () => setWait("again") }}>
          Check your connection. The rest of the page still works.
        </Notice>}
    </div></Sheet></SheetTakesFocus.Provider>;
  }
  return Object.assign(LazySheet, { preload: code.preload });
}

/** Fetches the page's sheets once the page has settled, and again when a lost connection is back. */
export function useIdlePreload(parts: readonly Preloadable[]) {
  useEffect(() => {
    const run = () => { for (const part of parts) part.preload().catch(() => {}); };
    const timer = setTimeout(run, PRELOAD_AFTER_MS);
    window.addEventListener("online", run);
    return () => { clearTimeout(timer); window.removeEventListener("online", run); };
  }, [parts]);
}
