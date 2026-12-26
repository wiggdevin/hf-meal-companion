import { useEffect, useRef, useState } from "react";

/** Which rows of a settings menu are open. A link such as `/settings#goals` opens its row, shows it and moves the focus there. */
export function useOpenRows<Id extends string>(ready: boolean, ids: readonly Id[]) {
  const [open, setOpen] = useState<readonly Id[]>([]), done = useRef(false);
  useEffect(() => {
    if (!ready || done.current) return; done.current = true;
    const id = ids.find((known) => `#${known}` === window.location.hash);
    if (!id) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address is known on the phone only
    setOpen([id]);
    const el = document.getElementById(id); el?.scrollIntoView(); el?.focus({ preventScroll: true });
  }, [ready, ids]);
  return (id: Id) => ({
    id, open: open.includes(id),
    onOpenChange: (next: boolean) => setOpen((cur) => (next ? [...cur, id] : cur.filter((other) => other !== id))),
  });
}
