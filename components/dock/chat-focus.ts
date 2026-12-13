"use client";

import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/** The closed dock's round ask button (AssistantField), where focus goes when the opener is gone. */
const ASK_BUBBLE = "[data-dock-ask]";

function canFocus(element: Element | null | undefined): element is HTMLElement {
  if (!(element instanceof HTMLElement) || element === document.body || !element.isConnected) return false;
  if (element.closest("[inert]") || element.matches(":disabled")) return false;
  return typeof element.checkVisibility !== "function" || element.checkVisibility();
}

/**
 * Closing the chat over the page gives the focus back to the control that opened it, or to the
 * dock's ask button when that control is gone or folded away (the ask field itself folds). The
 * overlay frees the page from `inert` in its layout cleanup, which React runs before this layout
 * effect, so the target can take the focus. A route change is not a close: the new page owns it.
 */
export function useChatFocusReturn(open: boolean, path: string, dock: RefObject<HTMLElement | null>): () => void {
  const opener = useRef<Element | null>(null);
  const was = useRef({ open, path });
  useLayoutEffect(() => {
    const before = was.current;
    was.current = { open, path };
    if (open || !before.open) return;
    const from = opener.current;
    opener.current = null;
    // Focus that already went somewhere the person can use stays there.
    if (before.path !== path || canFocus(document.activeElement)) return;
    const target = [from, dock.current?.querySelector(ASK_BUBBLE)].find(canFocus);
    target?.focus({ preventScroll: true });
  }, [open, path, dock]);
  return useCallback(() => { opener.current = document.activeElement; }, []);
}
