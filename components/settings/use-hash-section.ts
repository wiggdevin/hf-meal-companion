import { useEffect, useRef } from "react";

export function useHashSection(ready: boolean): void {
  const done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return; done.current = true;
    const id = /^#([a-z][\w-]{0,63})$/i.exec(window.location.hash)?.[1];
    const el = id ? document.getElementById(id) : null;
    if (el) { el.scrollIntoView(); el.focus({ preventScroll: true }); }
  }, [ready]);
}
