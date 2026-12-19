"use client";

import { useCallback, useEffect, useRef } from "react";

export const CHAT_HISTORY_KEY = "smcChatOverlay";
const BACK_FALLBACK_MS = 400;
let openings = 0;

function entryOf(state: unknown): number | null {
  const mark = state && typeof state === "object" ? (state as Record<string, unknown>)[CHAT_HISTORY_KEY] : null;
  return typeof mark === "number" ? mark : null;
}

/** Tracks a pushed history entry so back navigation closes the chat overlay. */
export function useChatHistory(open: boolean, onPop: () => void): () => void {
  const pushed = useRef<number | null>(null);
  const onPopRef = useRef(onPop);
  useEffect(() => { onPopRef.current = onPop; }, [onPop]);

  useEffect(() => {
    if (!open) { pushed.current = null; return; }
    const opening = ++openings;
    window.history.pushState({ [CHAT_HISTORY_KEY]: opening }, "");
    pushed.current = opening;
    const pop = () => {
      if (pushed.current !== opening || entryOf(window.history.state) === opening) return;
      pushed.current = null;
      onPopRef.current();
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [open]);

  return useCallback(() => {
    const opening = pushed.current;
    if (opening !== null && entryOf(window.history.state) === opening) {
      window.history.back();
      setTimeout(() => { if (pushed.current === opening) { pushed.current = null; onPopRef.current(); } }, BACK_FALLBACK_MS);
      return;
    }
    pushed.current = null;
    onPopRef.current();
  }, []);
}

export const onOverlayEntry = (): boolean => typeof window !== "undefined" && entryOf(window.history.state) !== null;
