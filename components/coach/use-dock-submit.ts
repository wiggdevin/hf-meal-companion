"use client";
import { useEffect, useLayoutEffect, useRef } from "react";
export const COACH_DOCK_SUBMIT_EVENT = "coach:dock-submit";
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
  const latestSend = useRef(send);
  useLayoutEffect(() => { latestSend.current = send; }, [send]);
  useEffect(() => {
    const receive = (e: Event) => {
      const d = (e as CustomEvent<{ text?: unknown; accepted?: boolean; received?: boolean }>).detail;
      if (d) d.received = true;
      const t = d?.text;
      if (typeof t === "string" && t.trim() && latestSend.current(t.trim()) === false && d) d.accepted = false;
    };
    window.addEventListener(COACH_DOCK_SUBMIT_EVENT, receive);
    return () => window.removeEventListener(COACH_DOCK_SUBMIT_EVENT, receive);
  }, []);
  useEffect(() => {
    if (!ready || pendingDockText === null) return;
    const text = pendingDockText; pendingDockText = null; send(text);
  }, [ready, send]);
}
