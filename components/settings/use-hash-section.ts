import { useEffect, useRef } from "react";

/** An in-page section id, and nothing else: the hash comes from the address bar. */
const SECTION_HASH = /^#([a-z][\w-]{0,63})$/i;

/**
 * Settings renders nothing until the phone's store is read, so a link to `/settings#goals` arrives
 * before its section exists and the browser's own jump finds nothing. Once, when the page first
 * renders its sections, this goes to the one the address names and puts focus there. Later changes
 * to the page never move the person again.
 */
export function useHashSection(ready: boolean): void {
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    const id = SECTION_HASH.exec(window.location.hash)?.[1];
    const section = id ? document.getElementById(id) : null;
    if (!section) return;
    section.scrollIntoView();
    section.focus({ preventScroll: true });
  }, [ready]);
}
