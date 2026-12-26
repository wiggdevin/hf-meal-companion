import { useEffect, useRef, useState } from "react";

/** Which rows of a settings menu are open. A link such as `/settings#goals` arrives with its row open, in view and with the focus. */
export function useOpenRows<Id extends string>(ready: boolean, ids: readonly Id[]) {
  // The address is known on the phone only, so it is read once, in the first render that shows the rows.
  const [open, setOpen] = useState<readonly Id[] | null>(null), arrived = useRef(false);
  if (ready && open === null) setOpen(ids.filter((id) => `#${id}` === window.location.hash));
  useEffect(() => {
    if (open === null || arrived.current) return; arrived.current = true;
    const el = open.length > 0 ? document.getElementById(open[0]) : null;
    el?.scrollIntoView(); el?.focus({ preventScroll: true });
  }, [open]);
  return (id: Id) => ({
    id, open: open?.includes(id) ?? false,
    onOpenChange: (next: boolean) => setOpen((cur) => (next ? [...cur ?? [], id] : (cur ?? []).filter((other) => other !== id))),
  });
}
