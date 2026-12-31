import type { CachedMessage } from "@/lib/coach-client";

export const HISTORY_PAGE_SIZE = 50;
export type PrependAnchor = { scrollHeight: number; scrollTop: number };
export const capturePrependAnchor = (el: HTMLElement): PrependAnchor => ({ scrollHeight: el.scrollHeight, scrollTop: el.scrollTop });
export const restorePrependAnchor = (el: HTMLElement, anchor: PrependAnchor): void => {
  el.scrollTop = anchor.scrollTop + el.scrollHeight - anchor.scrollHeight;
};
export function prependMessages<T extends Pick<CachedMessage, "id" | "seq">>(current: readonly T[], older: readonly T[]): T[] {
  // What is on the screen stays in the order it came: a reply that could not be saved has no real place among the stored ones.
  const shown = new Set(current.map((m) => m.id));
  return [...older.filter((m) => !shown.has(m.id)).sort((a, b) => a.seq - b.seq), ...current];
}
export const oldestMessageSeq = (messages: readonly Pick<CachedMessage, "seq">[]): number | null => messages[0]?.seq ?? null;
export const pageMayHaveOlder = (messages: readonly unknown[], limit = HISTORY_PAGE_SIZE): boolean => messages.length === limit;
