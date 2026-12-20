import { slotForNow } from "@/lib/capture-client";
import { localDate } from "@/lib/coach/chat-state";
import { resolveDay } from "@/lib/resolve";
import { loadStore } from "@/lib/store";
import type { SlotId } from "@/lib/types";
export type AttachmentMoment = { localDate: string; slot: SlotId; tz: string };
export type CaptureInstant = { at: Date; moment: AttachmentMoment };
export function attachmentMoment(at: Date = new Date()): AttachmentMoment {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", date = localDate(tz, at);
  return { localDate: date, tz, slot: slotForNow(resolveDay(loadStore(), date).slots, at.getHours() * 60 + at.getMinutes()) };
}
export const captureInstant = (at: Date = new Date()): CaptureInstant => ({ at, moment: attachmentMoment(at) });
