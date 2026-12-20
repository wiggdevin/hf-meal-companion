export type StepTimer = { minutes: number; phrase: string; range: boolean };

// Boundary excludes decimals, fractions, negatives, and hyphenated ranges ("5-7 minutes").
const DURATION = /(^|[^\d.,/\-–—\w])(\d+)(?:\s+to\s+(\d+))?\s*(minutes?|hours?)\b/gi;

export function stepTimers(text: string): StepTimer[] {
  const timers: StepTimer[] = [];
  for (const [, , lowText, highText, unit] of text.matchAll(DURATION)) {
    const low = Number(lowText);
    const high = highText === undefined ? null : Number(highText);
    if (!(low > 0) || (high !== null && !(high > low))) continue;
    timers.push({
      minutes: low * (unit.toLowerCase().startsWith("hour") ? 60 : 1), range: high !== null,
      phrase: high === null ? `${low} ${unit}` : `${low} to ${high} ${unit}`,
    });
  }
  return timers;
}

export const timerLabel = (timer: StepTimer) => `Start ${timer.minutes} min timer`;
export function timeLeft(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
