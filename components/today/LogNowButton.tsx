"use client";

import { useEffect, useRef } from "react";

/** Quick-log pill button that restores focus when an inset card log panel closes. */
export default function LogNowButton({ onOpen, wide = false, opensDialog = false, panelOpen = false }: {
  onOpen: () => void; wide?: boolean; opensDialog?: boolean; panelOpen?: boolean;
}) {
  const button = useRef<HTMLButtonElement>(null), openedInset = useRef(false), wasOpen = useRef(panelOpen);
  useEffect(() => {
    if (wasOpen.current && !panelOpen && openedInset.current) { openedInset.current = false; button.current?.focus(); }
    wasOpen.current = panelOpen;
  }, [panelOpen]);
  return <button ref={button} type="button" aria-label="Log what you ate"
    onClick={() => { openedInset.current = !opensDialog; onOpen(); }}
    {...(opensDialog ? { "aria-haspopup": "dialog" as const } : {})}
    className="tap flex h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border-hairline border px-4 text-caption font-semibold text-charcoal">
    <span><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
      strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></span>
    {wide ? "Log what you ate" : "Log"}
  </button>;
}
