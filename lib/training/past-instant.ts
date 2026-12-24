import { timeInput } from "@/lib/training/figures";
import { dateInZone, instantAt } from "@/lib/zoned-time";

const [STEP_MS, LONGEST_REPEAT_MS] = [15 * 60_000, 3 * 3_600_000];

/** Resolves a clock time of a past event. In the hour that DST fall-back repeats, it is the occurrence closest to `near`, the moment being
 *  corrected, that also comes after `after`; without them, the later occurrence if <= `now`. */
export function pastInstantAt(date: string, time: string, tz: string, now: Date, near?: Date, after?: Date): Date | null {
  const first = instantAt(date, time, tz);
  if (first === null) return null;
  for (let later = LONGEST_REPEAT_MS; later > 0; later -= STEP_MS) {
    const at = new Date(first.getTime() + later);
    if (at.getTime() > now.getTime() || dateInZone(at, tz) !== date || timeInput(at, tz) !== time) continue;
    return near && Math.abs(+first - +near) < Math.abs(+at - +near) && !(after && first <= after) ? first : at;
  }
  return first;
}
