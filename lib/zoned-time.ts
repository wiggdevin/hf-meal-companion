const DAY_MS = 86_400_000;
export function dateInZone(at: Date, tz: string): string | null {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
    }).format(at);
  } catch { return null; }
}
export function instantAt(date: string, time: string, tz: string): Date | null {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const target = Date.UTC(year, month - 1, day, hour, minute);
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
    const shown = (at: number) => {
      const parts = Object.fromEntries(formatter.formatToParts(new Date(at))
        .filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]));
      return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
    };
    const before = shown(target - DAY_MS) - (target - DAY_MS);
    const after = shown(target + DAY_MS) - (target + DAY_MS);
    const earlier = target - Math.max(before, after);
    const later = target - Math.min(before, after);
    const instant = shown(earlier) === target ? earlier
      : shown(later) === target ? later
      : target - before;
    const result = new Date(instant);
    return dateInZone(result, tz) === date ? result : null;
  } catch { return null; }
}
