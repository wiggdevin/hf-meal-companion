"use client";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { placePopover, type PopoverPlacement, type PopoverRect, type PopoverSide } from "@/lib/dom/popover-place";
const RECENT_PRESS_MS = 1000;
const INTERACTIVE = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"], input, select, textarea, label, [tabindex]';
let lastPress: { target: Element; at: number } | null = null;
let trackingInstalled = false;
function captureTrigger(): Element | null {
  if (typeof document === "undefined") return null;
  if (!trackingInstalled) {
    trackingInstalled = true;
    document.addEventListener("pointerdown", (e: PointerEvent) => {
      if (e.target instanceof Element) lastPress = { target: e.target, at: performance.now() };
    }, { capture: true, passive: true });
  }
  if (lastPress?.target.isConnected && performance.now() - lastPress.at <= RECENT_PRESS_MS) {
    return lastPress.target.closest(INTERACTIVE) ?? lastPress.target;
  }
  const active = document.activeElement;
  return active && active !== document.body && active !== document.documentElement ? active : null;
}
const rectOf = (el: Element | null): PopoverRect | null => {
  if (!el || typeof el.getBoundingClientRect !== "function") return null;
  const { top, bottom, left, right } = el.getBoundingClientRect();
  return { top, bottom, left, right };
};
const px = (value: string) => (Number.isFinite(Number.parseFloat(value)) ? Number.parseFloat(value) : 0);
export function usePopoverPlacement(
  root: RefObject<HTMLElement | null>, card: RefObject<HTMLElement | null>, body?: RefObject<HTMLElement | null>,
): { placement: PopoverPlacement | null; trigger: Element | null } {
  const [trigger] = useState(captureTrigger);
  const [triggerRect] = useState(() => rectOf(trigger));
  const [placement, setPlacement] = useState<PopoverPlacement | null>(null);
  const side = useRef<PopoverSide | undefined>(undefined);
  useLayoutEffect(() => {
    const layer = root.current;
    const surface = card.current;
    if (!layer || !surface) return;
    const place = (remeasure: boolean) => {
      const style = getComputedStyle(layer);
      const vp = window.visualViewport;
      const viewTop = vp?.offsetTop ?? 0;
      const viewHeight = vp?.height ?? window.innerHeight;
      const scroller = body?.current;
      const next = placePopover({
        trigger: remeasure && trigger?.isConnected ? rectOf(trigger) : triggerRect,
        viewportWidth: vp?.width ?? window.innerWidth,
        areaTop: viewTop + px(style.paddingTop),
        areaBottom: viewTop + viewHeight - px(style.paddingBottom),
        cardHeight: surface.offsetHeight + (scroller ? scroller.scrollHeight - scroller.clientHeight : 0),
        side: side.current,
        layerHeight: layer.clientHeight || window.innerHeight,
      });
      side.current = next.side;
      setPlacement((prev) => (prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    place(false);
    const onViewport = () => place(true);
    window.addEventListener("resize", onViewport);
    window.visualViewport?.addEventListener("resize", onViewport);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => place(false));
    if (observer) {
      observer.observe(surface);
      if (body?.current) for (const child of Array.from(body.current.children)) observer.observe(child);
    }
    return () => {
      window.removeEventListener("resize", onViewport);
      window.visualViewport?.removeEventListener("resize", onViewport);
      observer?.disconnect();
    };
  }, [root, card, body, trigger, triggerRect]);
  return { placement, trigger };
}
