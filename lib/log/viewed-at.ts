/** Use the viewed past day's slot time (default 12:00) for logs; undefined for today/future. */
export function viewedLogAt(viewedDate: string, todayIso: string, slotTime?: string): Date | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(viewedDate) || viewedDate >= todayIso) return undefined;
  return new Date(`${viewedDate}T${slotTime && /^\d{2}:\d{2}$/.test(slotTime) ? slotTime : "12:00"}:00`);
}
