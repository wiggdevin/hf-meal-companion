/** Today gesture thresholds, calendar/swipe decisions, quarter-hour list and tap disambiguator. */
export const LONG_PRESS_MS = 450;
export const PRESS_SLOP_PX = 8;
export const CALENDAR_HOLD_MS = LONG_PRESS_MS;
export const CALENDAR_EXPAND_PX = 48;
export const CALENDAR_COLLAPSE_PX = 24;
export const CALENDAR_COLLAPSE_VELOCITY = 0.5;
export const SWIPE_REVEAL_PX = 64;
export const SWIPE_DISMISS_PX = 160;
export const GESTURE_DOMINANCE = 2;
export const SWIPE_DOMINANCE = GESTURE_DOMINANCE;
export const DOUBLE_TAP_MS = 220;

export const calendarDragDecision = (deltaY: number, velocityY: number, heldMs: number): "expand" | "collapse" | null =>
  deltaY <= -CALENDAR_COLLAPSE_PX && velocityY <= -CALENDAR_COLLAPSE_VELOCITY ? "collapse"
    : heldMs >= CALENDAR_HOLD_MS && deltaY >= CALENDAR_EXPAND_PX ? "expand" : null;

export function swipeDismissDecision(deltaX: number, deltaY: number): "reveal" | "dismiss" | null {
  const left = -deltaX;
  if (left <= 0 || left < Math.abs(deltaY) * SWIPE_DOMINANCE) return null;
  return left >= SWIPE_DISMISS_PX ? "dismiss" : left >= SWIPE_REVEAL_PX ? "reveal" : null;
}

export const todayDismissalKey = (accountId: string, date: string, cardId: string) =>
  `smc:u:${accountId}:today-dismissed:${date}:${cardId}`;

const QUARTER_HOURS: readonly string[] = Object.freeze(Array.from({ length: 96 }, (_, i) =>
  `${String(Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`));
export const quarterHours = () => QUARTER_HOURS;

export function createTapDisambiguator(onSingle: () => void, onDouble: () => void, delayMs = DOUBLE_TAP_MS) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => { if (timer !== null) clearTimeout(timer); timer = null; };
  return {
    click(detail: number) {
      if (detail === 0) { cancel(); onSingle(); return; }
      if (detail === 1) { cancel(); timer = setTimeout(() => { timer = null; onSingle(); }, delayMs); return; }
      if (detail === 2) { cancel(); onDouble(); }
    },
    cancel,
  };
}
