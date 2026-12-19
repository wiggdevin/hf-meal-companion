import type { CSSProperties, PointerEvent } from "react";
import { LENS_PILL_ID, LENS_ROUND_ID } from "@/components/dock/liquid-lens";
import { FADES, INSTANT, SPRINGS } from "@/lib/design/motion";

export const BUBBLE = 64;
export const SPLIT = 10;
export const PAD = 6;
export const TAB_GAP = 4;
export const COMPACT_SPLIT = 4;
export const COMPACT_TAB_GAP = 0;
export const TAB_MIN = 44;
export const TRAY_OPEN = 136;
export const DOCK_BOTTOM_OFFSET = 12;
export const COACH_HREF = "/coach";

export const MORPH = SPRINGS.bouncy;
export const LEAD_EDGE = SPRINGS.snappy;
export const TRAIL_EDGE = SPRINGS.bouncy;
export const PRESS = SPRINGS.snappy;
export const GROW = SPRINGS.snappy;
export const FADE = FADES.quick;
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
