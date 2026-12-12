/**
 * Cook mode timers (Phase 20 2a R5, D10): the durations a step's own text names. "N minute(s)",
 * "N to M minutes" and "N hour(s)", N and M whole numbers. A range starts the lower bound and keeps
 * the range in its words. Nothing is inferred: a step that names no time has no timer, and a number
 * that is part of a larger one ("1.5 hours", "1/2 hour", "-5 minutes", "5-7 minutes") names no
 * whole-number time, so it gets none rather than a wrong one. Pure.
 */
export type StepTimer = {
  /** The lower bound, in whole minutes. */
  minutes: number;
  /** The phrase as the step says it, e.g. "5 to 7 minutes". */
  phrase: string;
  /** True when the step names a range. */
  range: boolean;
};

// The character before N must not continue a number (a digit, a decimal point or comma, a
// fraction slash, a minus sign or a dash); the start of the text counts as a boundary.
const DURATION = /(^|[^\d.,/\-–—\w])(\d+)(?:\s+to\s+(\d+))?\s*(minutes?|hours?)\b/gi;

export function stepTimers(text: string): StepTimer[] {
  const timers: StepTimer[] = [];
  for (const match of text.matchAll(DURATION)) {
    const [, , lowText, highText, unit] = match;
    const low = Number(lowText);
    const high = highText === undefined ? null : Number(highText);
    if (!(low > 0) || (high !== null && !(high > low))) continue;
    const perUnit = unit.toLowerCase().startsWith("hour") ? 60 : 1;
    timers.push({ minutes: low * perUnit, range: high !== null,
      phrase: high === null ? `${low} ${unit}` : `${low} to ${high} ${unit}` });
  }
  return timers;
}

/** "Start N min timer". */
export function timerLabel(timer: StepTimer): string {
  return `Start ${timer.minutes} min timer`;
}

/** The time left as m:ss (or h:mm:ss). */
export function timeLeft(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}
