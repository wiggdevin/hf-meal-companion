import { timeInput } from "@/lib/training/figures";
import { dateInZone, instantAt } from "@/lib/zoned-time";

const STEP_MS = 15 * 60_000;
/** No zone repeats more than this at once. */
const LONGEST_REPEAT_MS = 3 * 3_600_000;

/**
 * The instant a person means by a clock time of something that is over. In the hour that comes twice
 * when the clocks go back, that is the later one, unless it has not come yet; `instantAt` alone gives
 * the first.
 */
export function pastInstantAt(date: string, time: string, tz: string, now: Date): Date | null {
  const first = instantAt(date, time, tz);
  if (first === null) return null;
  for (let later = LONGEST_REPEAT_MS; later > 0; later -= STEP_MS) {
    const at = new Date(first.getTime() + later);
    if (at.getTime() <= now.getTime() && dateInZone(at, tz) === date && timeInput(at, tz) === time) return at;
  }
  return first;
}
