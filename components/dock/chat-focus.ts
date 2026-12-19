"use client";

import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

const ASK_BUBBLE = "[data-dock-ask]";

function canFocus(el: Element | null | undefined): el is HTMLElement {
  if (!(el instanceof HTMLElement) || el === document.body || !el.isConnected) return false;
  if (el.closest("[inert]") || el.matches(":disabled")) return false;
  return typeof el.checkVisibility !== "function" || el.checkVisibility();
}

/** Restores focus to the opener (or dock ask bubble) when closing the overlay on the same route. */
export function useChatFocusReturn(open: boolean, path: string, dock: RefObject<HTMLElement | null>): () => void {
  const opener = useRef<Element | null>(null);
  const was = useRef({ open, path });
  useLayoutEffect(() => {
    const before = was.current;
    was.current = { open, path };
    if (open || !before.open) return;
    const from = opener.current;
    opener.current = null;
    if (before.path !== path || canFocus(document.activeElement)) return;
    [from, dock.current?.querySelector(ASK_BUBBLE)].find(canFocus)?.focus({ preventScroll: true });
  }, [open, path, dock]);
  return useCallback(() => { opener.current = document.activeElement; }, []);
}
