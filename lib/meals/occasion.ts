/** Single clock-band table for meal occasions across the app. Pure. */
export type Occasion = "breakfast" | "lunch" | "dinner" | "snack" | "other";
export const OCCASIONS: readonly Occasion[] = ["breakfast", "lunch", "dinner", "snack", "other"];
export type OccasionOverrides = Readonly<Partial<Record<string, Occasion>>>;

// 22:00 itself stays dinner; 22:01–03:59 is "other" (overnight).
const OCCASION_BANDS: readonly { occasion: Occasion; from: number; to: number }[] = [
  { occasion: "breakfast", from: 4 * 60, to: 10 * 60 + 30 },
  { occasion: "lunch", from: 10 * 60 + 30, to: 15 * 60 },
  { occasion: "snack", from: 15 * 60, to: 17 * 60 },
  { occasion: "dinner", from: 17 * 60, to: 22 * 60 + 1 },
];

const CLOCK = /^\s*(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?\s*m?\.?\s*$/i;

export function clockMinutes(clock: string | null | undefined): number | null {
  if (!clock) return null;
  const match = CLOCK.exec(clock);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? "0");
  const half = match[3]?.toLowerCase();
  if (minute > 59 || hour > 23 || (half && (hour < 1 || hour > 12))) return null;
  if (half === "p" && hour < 12) hour += 12;
  if (half === "a" && hour === 12) hour = 0;
  return hour * 60 + minute;
}

export function clockLabel(clock: string | null | undefined): string | null {
  const minutes = clockMinutes(clock);
  if (minutes === null) return null;
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

export function occasionAt(
  clock: string | null | undefined,
  options: { slot?: string | null; overrides?: OccasionOverrides } = {},
): Occasion {
  const chosen = options.slot ? options.overrides?.[options.slot] : undefined;
  if (chosen) return chosen;
  const minutes = clockMinutes(clock);
  if (minutes === null) return "other";
  return OCCASION_BANDS.find((b) => minutes >= b.from && minutes < b.to)?.occasion ?? "other";
}

export function isUntimed(occasion: Occasion, clock: string | null | undefined): boolean {
  return occasion === "other" && clockMinutes(clock) === null;
}
