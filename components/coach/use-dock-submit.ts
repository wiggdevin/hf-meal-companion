"use client";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useIsPresent } from "motion/react";
export const COACH_DOCK_SUBMIT_EVENT = "coach:dock-submit";
/** Words that waited for the conversation and were not sent after all, on their way back to the box. */
export const COACH_DOCK_RETURN_EVENT = "coach:dock-return";
let pendingDockText: string | null = null;
export function queueCoachDockText(text: string): boolean {
  const trimmed = text.trim(); if (!trimmed || pendingDockText !== null) return false;
  pendingDockText = trimmed; return true;
}
export const clearCoachDockText = () => { pendingDockText = null; };
export function deliverDockText(text: string): boolean {
  const detail: { text: string; accepted: boolean; received?: boolean } = { text, accepted: true };
  window.dispatchEvent(new CustomEvent(COACH_DOCK_SUBMIT_EVENT, { detail }));
  return detail.received ? detail.accepted : queueCoachDockText(text);
}
export function useCoachDockSubmit(send: (text: string) => boolean | void, ready = true): void {
  const latestSend = useRef(send), present = useIsPresent(); // A closing Dash hears nothing: the next one may already be there.
  useLayoutEffect(() => { latestSend.current = send; }, [send]);
  useEffect(() => {
    if (!present) return;
    const receive = (e: Event) => {
      const d = (e as CustomEvent<{ text?: unknown; accepted?: boolean; received?: boolean }>).detail;
      if (d) d.received = true;
      const t = d?.text;
      if (typeof t === "string" && t.trim() && latestSend.current(t.trim()) === false && d) d.accepted = false;
    };
    window.addEventListener(COACH_DOCK_SUBMIT_EVENT, receive);
    return () => window.removeEventListener(COACH_DOCK_SUBMIT_EVENT, receive);
  }, [present]);
  useEffect(() => {
    if (!ready || !present || pendingDockText === null) return;
    const text = pendingDockText; pendingDockText = null;
    if (send(text) === false) window.dispatchEvent(new CustomEvent(COACH_DOCK_RETURN_EVENT, { detail: { text } }));
  }, [ready, present, send]);
}
