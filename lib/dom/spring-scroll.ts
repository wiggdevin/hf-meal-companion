import { animate } from "motion/react";
import { MORPH } from "@/lib/design/motion";
const USER_INPUT = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
export const DOCK_CLEARANCE = 96;
export function scrollTargetFor(el: HTMLElement): number {
  const root = document.scrollingElement ?? document.documentElement;
  const offset = (parseFloat(getComputedStyle(el).scrollMarginTop) || 0)
    + (parseFloat(getComputedStyle(root).scrollPaddingTop) || 0);
  return Math.max(0, root.scrollTop + el.getBoundingClientRect().top - offset);
}
export function springScrollTo(to: number, reduce: boolean): () => void {
  const root = document.scrollingElement ?? document.documentElement;
  const from = root.scrollTop;
  if (Math.abs(to - from) < 1) return () => {};
  if (reduce) {
    root.scrollTop = to;
    return () => {};
  }
  const controls = animate(from, to, { ...MORPH.frame, onUpdate: (value) => { root.scrollTop = value; } });
  const stop = () => {
    controls.stop();
    for (const type of USER_INPUT) window.removeEventListener(type, stop);
  };
  for (const type of USER_INPUT) window.addEventListener(type, stop, { passive: true });
  void controls.finished.then(stop, stop);
  return stop;
}
export function springScrollIntoView(el: HTMLElement, reduce: boolean, finalShrink = 0): () => void {
  const root = document.scrollingElement ?? document.documentElement;
  const finalMax = Math.max(0, root.scrollHeight - finalShrink - root.clientHeight);
  return springScrollTo(Math.min(scrollTargetFor(el), finalMax), reduce);
}
