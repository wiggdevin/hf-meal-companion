/** Resolve photo eaten-at time from EXIF or picked timestamp when on the capture's local date. */
import { localDateFor } from "@/lib/log/contract";

const FUTURE_SLACK_MS = 5 * 60_000;
export type PhotoTimes = { exif: Date | null; picked: Date | null };

export function photoEatenAt(
  times: PhotoTimes, ctx: { localDate: string; tz: string; now: Date },
): { at: Date; source: "photo" | "picked" } | null {
  for (const [at, source] of [[times.exif, "photo"], [times.picked, "picked"]] as const) {
    if (at === null || !Number.isFinite(at.getTime()) || at.getTime() > ctx.now.getTime() + FUTURE_SLACK_MS) continue;
    if (localDateFor(at.toISOString(), ctx.tz) === ctx.localDate) return { at, source };
  }
  return null;
}

export function clockIn(at: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${part("hour")}:${part("minute")}`;
}

export function atClock(localDate: string, clock: string, tz: string): Date | null {
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDate);
  const time = /^(\d{2}):(\d{2})$/.exec(clock);
  if (!date || !time || Number(time[1]) > 23 || Number(time[2]) > 59) return null;
  const wanted = Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3]), Number(time[1]), Number(time[2]));
  let guess = wanted;
  for (let i = 0; i < 2; i += 1) {
    const shown = /^(\d{4})-(\d{2})-(\d{2})$/.exec(localDateFor(new Date(guess).toISOString(), tz) ?? "");
    if (!shown) return null;
    const [h, m] = clockIn(new Date(guess), tz).split(":").map(Number);
    guess += wanted - Date.UTC(Number(shown[1]), Number(shown[2]) - 1, Number(shown[3]), h, m);
  }
  const at = new Date(guess);
  return localDateFor(at.toISOString(), tz) === localDate ? at : null;
}
