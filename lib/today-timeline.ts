import type { LoggedFood, ResolvedSlot } from "@/lib/types";
export type TimelineItem =
  | { kind: "slot"; key: string; minutes: number; slot: ResolvedSlot }
  | { kind: "extra"; key: string; minutes: number; entry: LoggedFood };
export function slotMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : 0;
}
export function entryMinutes(at: string): number | null {
  const parsed = new Date(at);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.getHours() * 60 + parsed.getMinutes();
}
export function mergeTimeline(slots: ResolvedSlot[], extras: LoggedFood[]): TimelineItem[] {
  const items: TimelineItem[] = [
    ...slots.map((slot): TimelineItem => ({
      kind: "slot", key: `slot-${slot.slot}`, minutes: slotMinutes(slot.time), slot,
    })),
    ...extras.map((entry): TimelineItem => ({
      kind: "extra",
      key: `extra-${entry.id}`,
      minutes: entryMinutes(entry.at) ?? Number.MAX_SAFE_INTEGER,
      entry,
    })),
  ];
  const rank = (item: TimelineItem) => (item.kind === "slot" ? 0 : 1);
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) =>
      a.item.minutes - b.item.minutes ||
      rank(a.item) - rank(b.item) ||
      a.index - b.index)
    .map(({ item }) => item);
}
