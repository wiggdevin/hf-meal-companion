import type { CachedMessage } from "@/lib/coach-client";

export const HISTORY_PAGE_SIZE = 50;
export type PrependAnchor = { scrollHeight: number; scrollTop: number };
export const capturePrependAnchor = (el: HTMLElement): PrependAnchor => ({ scrollHeight: el.scrollHeight, scrollTop: el.scrollTop });
export const restorePrependAnchor = (el: HTMLElement, anchor: PrependAnchor): void => {
  el.scrollTop = anchor.scrollTop + el.scrollHeight - anchor.scrollHeight;
};
export function prependMessages<T extends Pick<CachedMessage, "id" | "seq">>(current: readonly T[], older: readonly T[]): T[] {
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const m of older) if (!byId.has(m.id)) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}
export const oldestMessageSeq = (messages: readonly Pick<CachedMessage, "seq">[]): number | null => messages[0]?.seq ?? null;
export const pageMayHaveOlder = (messages: readonly unknown[], limit = HISTORY_PAGE_SIZE): boolean => messages.length === limit;
