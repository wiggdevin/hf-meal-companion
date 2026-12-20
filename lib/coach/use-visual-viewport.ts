"use client";

import { useEffect, useState, type RefObject } from "react";

export const KEYBOARD_HEIGHT_DELTA = 120;
export function useVisualViewport(shell: RefObject<HTMLElement | null>): boolean {
  const [isKeyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let frame: number | null = null;
    const apply = () => {
      frame = null;
      const el = shell.current;
      if (!el) return;
      el.style.setProperty("--visual-viewport-height", `${viewport.height}px`);
      el.style.setProperty("--visual-viewport-offset-top", `${viewport.offsetTop}px`);
      setKeyboardOpen(window.innerHeight - viewport.height > KEYBOARD_HEIGHT_DELTA);
    };
    const schedule = () => {
      if (frame !== null) return;
      frame = -1;
      const requested = window.requestAnimationFrame(apply);
      if (frame !== null) frame = requested;
    };
    schedule();
    viewport.addEventListener("resize", schedule);
    viewport.addEventListener("scroll", schedule);
    return () => {
      viewport.removeEventListener("resize", schedule);
      viewport.removeEventListener("scroll", schedule);
      if (frame !== null && frame >= 0) window.cancelAnimationFrame(frame);
    };
  }, [shell]);
  return isKeyboardOpen;
}
