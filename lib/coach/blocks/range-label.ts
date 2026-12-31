/** "Dec 18 – Dec 31, 2026": the days a chart covers. */
export function rangeLabel(start: string, end: string): string {
  const fmt = (date: string, year: boolean) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US",
    { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
  return start === end ? fmt(end, true) : `${fmt(start, start.slice(0, 4) !== end.slice(0, 4))} – ${fmt(end, true)}`;
}
