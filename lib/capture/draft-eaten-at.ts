/** Resolve eaten-at instant and zone for dock captures (capture time -> message time -> now -> midday). */
import { dateInZone, instantAt } from "@/lib/zoned-time";

export const CAPTURE_SKEW_MS = 5 * 60_000;
export type DraftClock = { localDate: string; capturedAt?: string; capturedTz?: string };

const readable = (value: string | null | undefined): Date | null => {
  if (!value) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
};

export const knownZone = (tz: string | null | undefined): string | null =>
  tz && dateInZone(new Date(0), tz) !== null ? tz : null;

export const draftZone = (block: DraftClock, tz: string): string | null =>
  knownZone(block.capturedTz) ?? knownZone(tz);

export function draftEatenAt(
  block: DraftClock, tz: string, now: Date = new Date(), messageCreatedAt?: string | null,
): Date | null {
  const zone = draftZone(block, tz);
  if (!zone) return null;
  const onDate = (at: Date | null): at is Date => at !== null && dateInZone(at, zone) === block.localDate;
  const captured = readable(block.capturedAt);
  if (onDate(captured)) return captured;
  const saved = readable(messageCreatedAt);
  if (onDate(saved)) return saved;
  return onDate(now) ? now : instantAt(block.localDate, "12:00", zone);
}

export function stampCapture(
  attachment: { localDate: string; tz?: string }, at: string | undefined, accountTz: string, nowMs: number,
): { capturedAt?: string; capturedTz?: string } {
  const zone = knownZone(attachment.tz) ?? knownZone(accountTz);
  if (!zone) return {};
  const fits = (d: Date | null): d is Date =>
    d !== null && d.getTime() <= nowMs + CAPTURE_SKEW_MS && dateInZone(d, zone) === attachment.localDate;
  const phone = readable(at);
  if (fits(phone)) return { capturedAt: phone.toISOString(), capturedTz: zone };
  const server = new Date(nowMs);
  return fits(server) ? { capturedAt: server.toISOString(), capturedTz: zone } : { capturedTz: zone };
}
