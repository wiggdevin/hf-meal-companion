import type { PointerEvent as ReactPointerEvent, RefObject } from "react";

export const inPhone = () => typeof window !== "undefined" && window.jadasNative?.isNativeIOS === true;
export const phoneMotion = () => inPhone() && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
export const tapFeedback = (kind: "select" | "light") => { if (inPhone()) window.jadasNative?.feedback?.(kind); };

const END_EVENTS = ["pointerup", "pointercancel", "lostpointercapture"] as const;

export function restoreDialogFocus(dialog: RefObject<HTMLDialogElement | null>, target: HTMLElement | null) {
  const active = document.activeElement;
  const movedOutside = active instanceof HTMLElement && active !== document.body && !dialog.current?.contains(active);
  if (!movedOutside && target?.isConnected) target.focus({ preventScroll: true });
}

/** Closes native dialog after slide-out animation when phone motion is enabled. */
export function dismissSheet(panel: HTMLDialogElement | null, offset = 0) {
  if (!panel?.open) return;
  const sheet = panel.querySelector<HTMLElement>(".sheet");
  if (!phoneMotion() || !sheet?.animate) { panel.close(); return; }
  if (panel.dataset.closing) return;
  panel.dataset.closing = "true";
  const anim = sheet.animate([{ transform: `translateY(${offset}px)` }, { transform: "translateY(105%)" }],
    { duration: 220, easing: "cubic-bezier(.32,.72,0,1)", fill: "forwards" });
  const finish = () => { delete panel.dataset.closing; if (panel.open) panel.close(); anim.cancel(); };
  anim.finished.then(finish, finish);
}

/** Pull-to-dismiss gesture for sheet grabber/title handles on native iOS. */
export function pullSheet(event: ReactPointerEvent<HTMLDivElement>) {
  if (!inPhone() || !event.isPrimary || event.button !== 0 || (event.target as Element).closest("button,a,input")) return;
  const handle = event.currentTarget, sheet = handle.closest<HTMLElement>(".sheet"), dialog = handle.closest("dialog");
  if (!sheet || !dialog || dialog.dataset.closing || !handle.setPointerCapture) return;
  const id = event.pointerId, origin = event.clientY, limit = Math.min(120, sheet.offsetHeight * 0.31);
  let y = 0, last = origin, when = event.timeStamp, velocity = 0;
  handle.setPointerCapture(id);
  const move = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    y = Math.max(0, e.clientY - origin);
    velocity = (e.clientY - last) / Math.max(1, e.timeStamp - when);
    when = e.timeStamp; last = e.clientY;
    sheet.style.transform = `translateY(${y}px)`;
  };
  const finish = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    handle.removeEventListener("pointermove", move);
    for (const type of END_EVENTS) handle.removeEventListener(type, finish);
    sheet.style.removeProperty("transform");
    if (e.type === "pointerup" && (y > limit || (y > 28 && velocity > 0.65 && e.timeStamp - when < 90))) {
      tapFeedback("light"); dismissSheet(dialog, y);
    } else if (y && phoneMotion()) {
      sheet.animate?.([{ transform: `translateY(${y}px)` }, { transform: "translateY(0)" }],
        { duration: 260, easing: "cubic-bezier(.22,1.26,.36,1)" });
    }
  };
  handle.addEventListener("pointermove", move);
  for (const type of END_EVENTS) handle.addEventListener(type, finish);
}
