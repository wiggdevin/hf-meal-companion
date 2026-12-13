import type { PointerEvent as ReactPointerEvent } from "react";

export function inPhone() {
  return typeof window !== "undefined" && window.jadasNative?.isNativeIOS === true;
}

export function phoneMotion() {
  return inPhone() && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function tapFeedback(kind: "select" | "light") {
  if (phoneMotion()) window.jadasNative?.feedback?.(kind);
}

const drawer = "cubic-bezier(.32,.72,0,1)";

// Keep the native dialog modal (focus, inert background, escape) until it has left the screen.
export function dismissSheet(panel: HTMLDialogElement | null, offset = 0) {
  if (!panel?.open) return;
  const sheet = panel.querySelector<HTMLElement>(".sheet");
  if (!phoneMotion() || !sheet?.animate) { panel.close(); return; }
  if (panel.dataset.closing) return;
  panel.dataset.closing = "true";
  const animation = sheet.animate([
    { transform: "translateY(" + offset + "px)" }, { transform: "translateY(105%)" },
  ], { duration: 220, easing: drawer, fill: "forwards" });
  const finish = () => {
    delete panel.dataset.closing;
    if (panel.open) panel.close();
    animation.cancel();
  };
  animation.finished.then(finish, finish);
}

/** Only the grabber and title own this gesture. Scrolling the content and editing text stay native. */
export function pullSheet(event: ReactPointerEvent<HTMLDivElement>) {
  if (!inPhone() || !event.isPrimary || event.button !== 0 || (event.target as Element).closest("button,a,input")) return;
  const handle = event.currentTarget;
  const sheet = handle.closest<HTMLElement>(".sheet");
  const dialog = handle.closest("dialog");
  if (!sheet || !dialog || dialog.dataset.closing || !handle.setPointerCapture) return;
  const id = event.pointerId;
  const origin = event.clientY;
  const limit = Math.min(120, sheet.offsetHeight * .31);
  let y = 0, last = origin, when = event.timeStamp, velocity = 0;
  handle.setPointerCapture(id);
  const move = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    y = Math.max(0, e.clientY - origin);
    velocity = (e.clientY - last) / Math.max(1, e.timeStamp - when);
    when = e.timeStamp;
    last = e.clientY;
    sheet.style.transform = "translateY(" + y + "px)";
  };
  const finish = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    handle.removeEventListener("pointermove", move);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) handle.removeEventListener(type, finish);
    sheet.style.removeProperty("transform");
    if (e.type === "pointerup" && (y > limit || (y > 28 && velocity > .65 && e.timeStamp - when < 90))) {
      tapFeedback("light");
      dismissSheet(dialog, y);
    } else if (y && phoneMotion()) {
      sheet.animate?.([{ transform: "translateY(" + y + "px)" }, { transform: "translateY(0)" }],
        { duration: 260, easing: "cubic-bezier(.22,1.26,.36,1)" });
    }
  };
  handle.addEventListener("pointermove", move);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) handle.addEventListener(type, finish);
}
