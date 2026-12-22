// Which night is "last night", in one place: the food engine, the training card and Sleep & recovery must all name the same one.
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type { ManualSleep, SleepNight } from "@/lib/health/workouts";

const FORMATS = new Map<string, Intl.DateTimeFormat>();
function local(iso: string, tz: string): { date: string; hour: number } {
  let format = FORMATS.get(tz);
  if (!format) FORMATS.set(tz, format = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }));
  const at = Object.fromEntries(format.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { date: `${at.year}-${at.month}-${at.day}`, hour: Number(at.hour) };
}
type Typed = Pick<ManualSleep, "start" | "end" | "savedAt">;
const isNap = (s: Typed, tz: string) => { const [from, to] = [local(s.start, tz), local(s.end, tz)]; return from.date === to.date && from.hour >= 12; };

/** Nights typed in by hand, each under the evening before the morning it ended, whichever side of midnight it began. Saving the same
 * morning again is a correction, so the latest save speaks for it; an afternoon nap does so only when no night was typed in. */
export function typedNights<T extends Typed>(typed: readonly T[], tz: string): Map<string, T> {
  const out = new Map<string, T>();
  for (const s of typed) {
    const evening = addDays(local(s.end, tz).date, -1); const held = out.get(evening);
    if (held) {
      const [nap, heldNap] = [isNap(s, tz), isNap(held, tz)];
      if (nap !== heldNap ? nap : Date.parse(s.savedAt) < Date.parse(held.savedAt)) continue;
    }
    out.set(evening, s);
  }
  return out;
}

type Night = Pick<SleepNight, "date" | "minutes"> & { manual?: Pick<ManualSleep, "minutes"> | null };
export const nightMinutes = (n: Pick<Night, "minutes" | "manual"> | undefined): number | null => n?.minutes ?? n?.manual?.minutes ?? null;
/** The night filed yesterday, else a measured one that began after midnight: the order the food engine reads them in. */
export function lastNight<T extends Night>(nights: readonly T[], today: string): T | null {
  for (const date of [addDays(today, -1), today]) {
    const night = nights.find((n) => n.date === date);
    if (night && nightMinutes(night) !== null) return night;
  }
  return null;
}
