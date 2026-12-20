/** Sticky-detent mapping for left swipe on meal cards (Clear -> Delete -> armed delete). Pure. */
export const CLEAR_AT = 80;
export const DELETE_AT = 160;
const HOLD = [36, 48] as const;
const HOLD_RATE = 0.22;

function stops(width: number) {
  const afterClear = CLEAR_AT + HOLD[0];
  const del = afterClear + (DELETE_AT - CLEAR_AT - HOLD[0] * HOLD_RATE);
  const afterDelete = del + HOLD[1];
  return { clear: CLEAR_AT, afterClear, del, afterDelete, armed: Math.max(afterDelete + 24, Math.max(1, width) * 0.6) };
}

export function swipeTravel(distance: number, width: number): number {
  const d = Math.max(0, distance);
  const s = stops(width);
  if (d <= s.clear) return d;
  if (d <= s.afterClear) return CLEAR_AT + (d - s.clear) * HOLD_RATE;
  if (d <= s.del) return CLEAR_AT + HOLD[0] * HOLD_RATE + (d - s.afterClear);
  if (d <= s.afterDelete) return DELETE_AT + (d - s.del) * HOLD_RATE;
  return Math.min(Math.max(1, width), DELETE_AT + HOLD[1] * HOLD_RATE + (d - s.afterDelete));
}

export function swipeStage(distance: number, width: number): 0 | 1 | 2 | 3 {
  const s = stops(width);
  return distance >= s.armed ? 3 : distance >= s.del ? 2 : distance >= s.clear ? 1 : 0;
}

export function leftSwipeOutcome(distance: number, width: number): "none" | "clear" | "actions" | "delete" {
  if (swipeStage(distance, width) === 3) return "delete";
  const travel = swipeTravel(distance, width);
  return travel >= (CLEAR_AT + DELETE_AT) / 2 ? "actions" : travel >= CLEAR_AT / 2 ? "clear" : "none";
}

export const trayStrength = (travel: number) => ({
  clear: Math.max(0, Math.min(1, travel / CLEAR_AT)),
  del: Math.max(0, Math.min(1, (travel - CLEAR_AT) / (DELETE_AT - CLEAR_AT))),
});
