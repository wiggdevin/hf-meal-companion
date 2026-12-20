/** Pure viewport placement for anchored pop-up cards. */
export type PopoverRect = { top: number; bottom: number; left: number; right: number };
export type PopoverSide = "below" | "above" | "center";
export type PopoverInput = {
  trigger: PopoverRect | null; viewportWidth: number; areaTop: number; areaBottom: number;
  cardHeight: number; side?: PopoverSide; layerHeight?: number;
  gutter?: number; gap?: number; maxWidth?: number;
};
export type PopoverPlacement = {
  side: PopoverSide; top: number; left: number; width: number; maxHeight: number;
  bottom?: number; originX: number; originY: number;
};
export const POPOVER_GUTTER = 16;
export const POPOVER_GAP = 8;
export const POPOVER_MAX_WIDTH = 480;
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));
const usable = (rect: PopoverRect | null, areaTop: number, areaBottom: number): rect is PopoverRect =>
  Boolean(rect && (rect.right - rect.left > 0 || rect.bottom - rect.top > 0) && rect.bottom > areaTop - 1 && rect.top < areaBottom + 1);
export function placePopover(input: PopoverInput): PopoverPlacement {
  const gutter = input.gutter ?? POPOVER_GUTTER;
  const gap = input.gap ?? POPOVER_GAP;
  const width = Math.max(0, Math.min(input.maxWidth ?? POPOVER_MAX_WIDTH, input.viewportWidth - gutter * 2));
  const left = (input.viewportWidth - width) / 2;
  const top0 = input.areaTop + gutter;
  const bottom0 = Math.max(top0, input.areaBottom - gutter);
  const maxHeight = bottom0 - top0;
  const height = Math.min(Math.max(0, input.cardHeight), maxHeight);
  const trigger = input.trigger;
  const anchored = trigger !== null && (input.side ? input.side !== "center" : usable(trigger, input.areaTop, input.areaBottom));
  if (!anchored || !trigger) {
    return { side: "center", top: top0 + (maxHeight - height) / 2, left, width, maxHeight, originX: width / 2, originY: height / 2 };
  }
  const spaceBelow = bottom0 - (trigger.bottom + gap);
  const spaceAbove = trigger.top - gap - top0;
  const side: PopoverSide = input.side
    ?? (height <= spaceBelow ? "below" : height <= spaceAbove ? "above" : spaceBelow >= spaceAbove ? "below" : "above");
  const top = clamp(side === "below" ? trigger.bottom + gap : trigger.top - gap - height, top0, bottom0 - height);
  const placed: PopoverPlacement = {
    side, top, left, width, maxHeight,
    originX: (trigger.left + trigger.right) / 2 - left,
    originY: (trigger.top + trigger.bottom) / 2 - top,
  };
  return side === "above" && input.layerHeight !== undefined
    ? { ...placed, bottom: input.layerHeight - (top + height) } : placed;
}
