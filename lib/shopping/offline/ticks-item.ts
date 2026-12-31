/** The name under which this phone keeps the shopping ticks. Alone, so that a page can look for them without loading the rest. */
export const TICKS_ITEM = "shopping-ticks";
/** How many of the kept ticks the server does not have yet. */
export function ticksToSend(kept: string | null | undefined): number {
  try { const rows: unknown = JSON.parse(kept ?? "[]"); return Array.isArray(rows) ? rows.filter((r) => !r?.sent).length : 0; } catch { return 0; }
}
