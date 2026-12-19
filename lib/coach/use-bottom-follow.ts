"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { capturePrependAnchor as captureAnchor, restorePrependAnchor as restoreAnchor, type PrependAnchor } from "@/lib/coach/thread-history";

const BOTTOM_EPSILON = 1;
export const FOLLOW_SLACK = 48;
const gap = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight;

export function useBottomFollow(contentVersion: unknown) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [hasNewMessage, setHasNewMessage] = useState(false);
  const isMounted = useRef(false);
  const isPinned = useRef(true);
  const prependAnchor = useRef<PrependAnchor | null>(null);
  const prependInFlight = useRef(false);
  const shouldFollow = useRef<boolean | null>(null);

  const clearPrepend = useCallback(() => { prependAnchor.current = null; prependInFlight.current = false; }, []);
  const scrollToBottom = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    clearPrepend();
    el.scrollTop = el.scrollHeight;
    isPinned.current = true;
    setHasNewMessage(false);
  }, [clearPrepend]);
  const captureBeforeUpdate = useCallback((force = false) => {
    const el = scroller.current;
    if (prependInFlight.current) return;
    prependAnchor.current = null;
    shouldFollow.current = force || !el || isPinned.current || gap(el) <= FOLLOW_SLACK;
  }, []);
  const capturePrependAnchor = useCallback(() => {
    const el = scroller.current;
    prependAnchor.current = el ? captureAnchor(el) : null;
    prependInFlight.current = prependAnchor.current !== null;
  }, []);
  const applyPrependAnchor = useCallback(() => {
    if (scroller.current && prependAnchor.current) restoreAnchor(scroller.current, prependAnchor.current);
  }, []);
  const restorePrependAnchor = useCallback(() => { applyPrependAnchor(); prependInFlight.current = false; }, [applyPrependAnchor]);

  useLayoutEffect(() => {
    if (!isMounted.current) { isMounted.current = true; scrollToBottom(); return; }
    if (prependAnchor.current) { shouldFollow.current = null; return; }
    const follow = shouldFollow.current ?? isPinned.current;
    shouldFollow.current = null;
    if (follow) scrollToBottom();
    else { isPinned.current = false; setHasNewMessage(true); }
  }, [contentVersion, scrollToBottom]);
  useLayoutEffect(() => {
    const el = content.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (prependAnchor.current) applyPrependAnchor();
      else if (isPinned.current) scrollToBottom();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [applyPrependAnchor, scrollToBottom]);
  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    if (prependAnchor.current) {
      const expected = prependAnchor.current.scrollTop + el.scrollHeight - prependAnchor.current.scrollHeight;
      if (Math.abs(el.scrollTop - expected) > BOTTOM_EPSILON) clearPrepend();
    }
    const atBottom = gap(el) <= BOTTOM_EPSILON;
    isPinned.current = atBottom;
    if (atBottom) setHasNewMessage(false);
  }, [clearPrepend]);

  return {
    cancelPrependAnchor: clearPrepend, captureBeforeUpdate, capturePrependAnchor,
    content, hasNewMessage, onScroll, restorePrependAnchor, scroller, scrollToBottom,
  };
}
