import type { CSSProperties, PointerEvent } from "react";
import { LENS_PILL_ID, LENS_ROUND_ID } from "@/components/dock/liquid-lens";
import { FADES, INSTANT, SPRINGS } from "@/lib/design/motion";

export const BUBBLE = 64, SPLIT = 10, PAD = 6, TAB_GAP = 4, COMPACT_SPLIT = 4, COMPACT_TAB_GAP = 0;
export const TAB_MIN = 44, TRAY_OPEN = 136, DOCK_BOTTOM_OFFSET = 12, COACH_HREF = "/coach";
export const MORPH = SPRINGS.bouncy, LEAD_EDGE = SPRINGS.snappy, TRAIL_EDGE = SPRINGS.bouncy;
export const PRESS = SPRINGS.snappy, GROW = SPRINGS.snappy, FADE = FADES.quick;
export { INSTANT };

export const lensVar = (shape: "pill" | "round") =>
  ({ "--lens": `url(#${shape === "pill" ? LENS_PILL_ID : LENS_ROUND_ID})` }) as CSSProperties;

export function sheen(event: PointerEvent<HTMLElement>) {
  const box = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty("--lx", `${event.clientX - box.left}px`);
  event.currentTarget.style.setProperty("--ly", `${event.clientY - box.top}px`);
  event.currentTarget.style.setProperty("--lo", "1");
}
export const sheenOff = (event: PointerEvent<HTMLElement>) => { event.currentTarget.style.setProperty("--lo", "0"); };
export const rubber = (distance: number, limit: number): number =>
  Math.sign(distance) * limit * (1 - Math.exp(-Math.abs(distance) / limit));
