// Symmetric replay window for unsigned Shortcut health payloads.
export const REPLAY_WINDOW_MS = 600_000;
export function withinReplayWindow(sentAt: string, now: Date, windowMs = REPLAY_WINDOW_MS): boolean {
  const t = Date.parse(sentAt);
  return !Number.isNaN(t) && Math.abs(now.getTime() - t) <= windowMs;
}
