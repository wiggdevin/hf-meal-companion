"use client";

import { useEffect, useRef, useState } from "react";
import { selectionHaptic } from "@/lib/haptics";
import { leftSwipeOutcome, swipeStage, swipeTravel } from "@/lib/today/swipe-detents";

export { leftSwipeOutcome } from "@/lib/today/swipe-detents";
export const TIMELINE_STEP = 44;
export const RESCHEDULE_ERROR_MS = 4000;
export type TimelinePosition = { y: number; offset: number };

export function quarterTime(index: number): string {
  const total = Math.max(0, Math.min(95, Math.round(index))) * 15;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function draggedMealTime(time: string, deltaY: number): string {
  const [h, m] = time.split(":").map(Number);
  return quarterTime((h * 60 + m) / 15 + deltaY / TIMELINE_STEP);
}

const isTextField = (t: EventTarget | null) =>
  t instanceof Element && !!t.closest("input, textarea, [contenteditable]:not([contenteditable='false'])");

export function useMealReschedule(time: string, onSave?: (time: string) => void | Promise<void>, onSwap?: () => void, onDelete?: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const suppressClick = useRef(false), busy = useRef(false), mounted = useRef(false);
  const saveRef = useRef(onSave), swapRef = useRef(onSwap), deleteRef = useRef(onDelete);
  const [preview, setPreview] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<TimelinePosition | null>(null);
  const [swipeX, setSwipeX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { saveRef.current = onSave; swapRef.current = onSwap; deleteRef.current = onDelete; }, [onSave, onSwap, onDelete]);
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), RESCHEDULE_ERROR_MS);
    return () => clearTimeout(t);
  }, [error]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let active = true;
    let g: { x: number; y: number; currentY: number; held: boolean; next: string; touch: boolean; swipe: boolean; dx: number; base: number; width: number; stage: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let scrollTimer: ReturnType<typeof setInterval> | undefined;
    let oldUserSelect = "";
    const bounds = () => ({ top: 110, bottom: Math.max(154, window.innerHeight - 110) });
    const update = () => {
      if (!g?.held) return;
      const { top, bottom } = bounds();
      const y = Math.max(top, Math.min(bottom, g.currentY));
      const index = Math.max(0, Math.min(95, g.base + (y - g.y) / TIMELINE_STEP));
      const next = quarterTime(index);
      if (next !== g.next) selectionHaptic();
      g.next = next; setPreview(next); setTimeline({ y, offset: y - index * TIMELINE_STEP });
    };
    const clear = () => {
      clearTimeout(timer); clearInterval(scrollTimer);
      if (g?.held) document.body.style.userSelect = oldUserSelect;
      g = null;
      if (active) { setPreview(null); setTimeline(null); setSwipeX(0); setDragging(false); }
    };
    const start = (x: number, y: number, target: EventTarget | null, touch: boolean) => {
      if ((!saveRef.current && !swapRef.current && !deleteRef.current) || busy.current) return;
      const control = target instanceof Element ? target.closest("button, input, textarea, a") : null;
      if (control && !control.hasAttribute("data-card-edit")) return;
      clear(); suppressClick.current = false;
      const [h, m] = time.split(":").map(Number);
      g = { x, y, currentY: y, held: false, next: time, touch, swipe: false, dx: 0, stage: 0, base: Math.round((h * 60 + m) / 15), width: el.getBoundingClientRect().width || el.clientWidth || 300 };
      if (!saveRef.current) return;
      timer = setTimeout(() => {
        if (!g) return;
        g.held = true;
        const { top, bottom } = bounds();
        g.y = Math.max(top, Math.min(bottom, g.y));
        oldUserSelect = document.body.style.userSelect;
        document.body.style.userSelect = "none";
        window.getSelection()?.removeAllRanges();
        suppressClick.current = true; setError(null); selectionHaptic(); update();
        scrollTimer = setInterval(() => {
          if (!g?.held) return;
          const b = bounds();
          const speed = g.currentY < b.top + 50 ? -Math.min(1, (b.top + 50 - g.currentY) / 50) : g.currentY > b.bottom - 50 ? Math.min(1, (g.currentY - b.bottom + 50) / 50) : 0;
          if (!speed) return;
          const delta = (Math.max(b.top, Math.min(b.bottom, g.currentY)) - g.y) / TIMELINE_STEP;
          g.base = Math.max(-delta, Math.min(95 - delta, g.base + speed * 0.18));
          update();
        }, 16);
      }, 450);
    };
    const move = (x: number, y: number, event: Event) => {
      if (!g) return;
      const dx = x - g.x, dy = y - g.y;
      if (!g.held) {
        if (!g.swipe && Math.hypot(dx, dy) > 8) {
          clearTimeout(timer); suppressClick.current = true;
          if (((swapRef.current && dx > 8) || (deleteRef.current && dx < -8)) && Math.abs(dx) > Math.abs(dy) * 1.4) { g.swipe = true; setDragging(true); }
          else { clear(); return; }
        }
        if (g.swipe) {
          if (event.cancelable) event.preventDefault();
          g.dx = dx;
          if (dx > 0) { setSwipeX(Math.min(96, dx)); return; }
          const stage = swipeStage(-dx, g.width);
          if (stage > g.stage) selectionHaptic();
          g.stage = stage; setSwipeX(-swipeTravel(-dx, g.width));
        }
        return;
      }
      if (event.cancelable) event.preventDefault();
      g.currentY = y; update();
    };
    const end = () => {
      const done = g; clear();
      if (done?.swipe && done.dx >= 64) { selectionHaptic(); swapRef.current?.(); return; }
      if (done?.swipe && done.dx < 0) {
        const out = leftSwipeOutcome(-done.dx, done.width);
        if (out === "delete") { selectionHaptic(); deleteRef.current?.(); }
        else if (out === "actions") setSwipeX(-160);
        else if (out === "clear") setSwipeX(-80);
        return;
      }
      if (!done?.held || done.next === time) return;
      busy.current = true; setSaving(true);
      Promise.resolve().then(() => (active ? saveRef.current?.(done.next) : undefined))
        .catch(() => { if (mounted.current) setError("Time could not be saved. Try again."); })
        .finally(() => { busy.current = false; if (mounted.current) setSaving(false); });
    };
    const listeners: [EventTarget, string, EventListener, AddEventListenerOptions?][] = [
      [el, "touchstart", ((e: TouchEvent) => (e.touches.length !== 1 ? clear() : start(e.touches[0].clientX, e.touches[0].clientY, e.target, true))) as EventListener, { passive: true }],
      [document, "touchmove", ((e: TouchEvent) => { if (!g?.touch) return; if (e.touches.length !== 1) clear(); else move(e.touches[0].clientX, e.touches[0].clientY, e); }) as EventListener, { passive: false }],
      [document, "touchend", (() => { if (g?.touch) end(); }) as EventListener],
      [document, "touchcancel", clear],
      [el, "pointerdown", ((e: PointerEvent) => { if (e.pointerType === "touch" || e.button !== 0) return; start(e.clientX, e.clientY, e.target, false); if (g) e.preventDefault(); }) as EventListener],
      [document, "pointermove", ((e: PointerEvent) => { if (g && !g.touch) move(e.clientX, e.clientY, e); }) as EventListener],
      [document, "pointerup", (() => { if (g && !g.touch) end(); }) as EventListener],
      [document, "pointercancel", clear],
      [el, "contextmenu", ((e: Event) => { if (!isTextField(e.target)) e.preventDefault(); }) as EventListener],
      [document, "selectstart", ((e: Event) => { if (g) e.preventDefault(); }) as EventListener],
      [document, "keydown", ((e: KeyboardEvent) => { if (e.key === "Escape") clear(); }) as EventListener],
      [window, "blur", clear],
    ];
    for (const [t, ev, fn, opts] of listeners) t.addEventListener(ev, fn, opts);
    return () => { active = false; clear(); for (const [t, ev, fn] of listeners) t.removeEventListener(ev, fn); };
  }, [time]);

  return {
    ref, preview, timeline, swipeX, dragging, error, saving,
    consumeSuppressedClick: () => { const s = suppressClick.current; suppressClick.current = false; return s; },
    toggleActions: () => setSwipeX((c) => (c < 0 ? 0 : -160)),
    closeActions: () => setSwipeX(0),
  };
}
