"use client";

import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

function canFocus(el: Element | null | undefined): el is HTMLElement {
  if (!(el instanceof HTMLElement) || el === document.body || !el.isConnected) return false;
  if (el.closest("[inert]") || el.matches(":disabled")) return false;
  return typeof el.checkVisibility !== "function" || el.checkVisibility();
}
/** Puts focus back on what opened Dash (or on the Dash button) when it closes on the same route. */
export function useChatFocusReturn(open: boolean, path: string, button: RefObject<HTMLElement | null>): () => void {
  const opener = useRef<Element | null>(null), was = useRef({ open, path });
  useLayoutEffect(() => {
    const before = was.current;
    was.current = { open, path };
    if (open || !before.open) return;
    const from = opener.current;
    opener.current = null;
    if (before.path !== path || canFocus(document.activeElement)) return;
    [from, button.current].find(canFocus)?.focus({ preventScroll: true });
  }, [open, path, button]);
  return useCallback(() => { opener.current = document.activeElement; }, []);
}
