"use client";

import { useCallback, useEffect, useRef } from "react";
import { takeBackStep } from "@/lib/dom/back-step";

export const CHAT_HISTORY_KEY = "smcDash";
const BACK_FALLBACK_MS = 400;
let openings = 0;
const entryOf = (s: unknown): number | null =>
  s && typeof s === "object" && typeof (s as Record<string, unknown>)[CHAT_HISTORY_KEY] === "number"
    ? (s as Record<string, number>)[CHAT_HISTORY_KEY] : null;
/** Tracks a pushed history entry so going back closes Dash, or first the page that is open inside it. */
export function useChatHistory(open: boolean, onPop: () => void): () => void {
  const pushed = useRef<number | null>(null), onPopRef = useRef(onPop);
  useEffect(() => { onPopRef.current = onPop; }, [onPop]);
  useEffect(() => {
    if (!open) { pushed.current = null; return; }
    const opening = ++openings;
    window.history.pushState({ [CHAT_HISTORY_KEY]: opening }, "");
    pushed.current = opening;
    const pop = () => {
      if (pushed.current !== opening || entryOf(window.history.state) === opening) return;
      if (takeBackStep()) { window.history.pushState({ [CHAT_HISTORY_KEY]: opening }, ""); return; }
      pushed.current = null; onPopRef.current();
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
    pushed.current = null; onPopRef.current();
  }, []);
}
