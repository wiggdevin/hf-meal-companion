// Pure formatting and parsing for training session figures. Unknown stays "Unknown", never 0.
import type { Workout } from "@/lib/health/workouts";
import type { SessionDetails, TrainingSession, TrainingSet } from "@/lib/training/schema";
import { liveSets, setNumber } from "@/lib/training/shared";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { kindOf } from "@/lib/training/logged";

export const UNKNOWN = "Unknown";
export const METRES: Record<DistanceUnit, number> = { km: 1000, mi: 1609.344 };
const KIND_TEXT: Record<TrainingSession["kind"], string> = { lift: "Lift", run: "Run", ride: "Ride" };
const trimmed = (n: number, digits = 2) => String(Number(n.toFixed(digits)));
const two = (n: number) => String(n).padStart(2, "0");
const inZone = (at: string, tz: string, opts: Intl.DateTimeFormatOptions) => new Date(at).toLocaleString("en-US", { timeZone: tz, ...opts });

export type Typed = { value: number | null; valid: boolean };

/** Parses a decimal (`,` accepted, `1,000` rejected as ambiguous) within `[min, max]` and `step`. */
export function parseFigure(text: string, { min, max, step }: { min: number; max: number; step?: number }): Typed {
  const clean = text.trim();
  if (clean === "") return { value: null, valid: true };
  if (!/^\d+([.,]\d*)?$/.test(clean) || /,\d{3}$/.test(clean)) return { value: null, valid: false };
  const value = Number(clean.replace(",", "."));
  const valid = value >= min && value <= max && (step === undefined || Number.isInteger(value / step));
  return { value: valid ? value : null, valid };
}

export function loadText(set: Pick<TrainingSet, "load" | "unit" | "bodyweight">): string {
  const weight = set.load === null ? null : `${trimmed(Math.abs(set.load))} ${set.unit}`;
  if (!set.bodyweight) return weight ?? "load unknown";
  if (weight === null || set.load === 0) return "bodyweight";
  return (set.load as number) < 0 ? `bodyweight with ${weight} of help` : `bodyweight + ${weight}`;
}
export const repsText = (reps: number | null): string => (reps === null ? "reps unknown" : `${reps} ${reps === 1 ? "rep" : "reps"}`);
export const setText = (set: Pick<TrainingSet, "load" | "unit" | "reps" | "rpe" | "bodyweight">): string =>
  [loadText(set), repsText(set.reps), ...(set.rpe === null ? [] : [`effort ${set.rpe}`])].join(", ");
export const sideText = (side: TrainingSet["side"]): string => side ?? "";

export function clockText(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const [h, m, rest] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  return h > 0 ? `${h}:${two(m)}:${two(rest)}` : `${m}:${two(rest)}`;
}
export function lengthText(ms: number): string {
  const s = Math.round(ms / 1000);
  return ([[Math.floor(s / 3600), "h"], [Math.floor((s % 3600) / 60), "min"], [s % 60, "s"]] as const)
    .filter(([n]) => n > 0).map(([n, u]) => `${n} ${u}`).join(" ") || "0 s";
}

export const toMetres = (value: number, unit: DistanceUnit): number => Math.round(value * METRES[unit] * 100) / 100;
export const fromMetres = (metres: number, unit: DistanceUnit): string => trimmed(metres / METRES[unit]);
export const distanceText = (metres: number | null, unit: DistanceUnit): string => (metres === null ? UNKNOWN : `${fromMetres(metres, unit)} ${unit}`);

/** Kilometres an hour that make a pace. Slower is no walk, and faster beats the world record for one kilometre, or any ride. */
const SPEEDS = { run: [2, 27.3], ride: [2, 80] } as const;
type Known<T> = T | null | undefined;
/** The average pace of a run, or the speed of a ride, as a number and its unit. Cardio that can be either (`null`) gets a speed, which is
 *  true of both. Null where the distance or the time is missing, or where they give a pace that nobody has. */
export function pace(kind: TrainingSession["kind"] | null, metres: Known<number>, ms: Known<number>, unit: DistanceUnit): [string, string] | null {
  if (kind === "lift" || !metres || !ms) return null;
  const kmh = metres * 3600 / ms, [low, high] = SPEEDS[kind ?? "ride"];
  if (!(kmh >= low && kmh <= high)) return null;
  return kind === "run" ? [clockText(Math.round(ms * METRES[unit] / metres / 1000)), unit === "km" ? "per km" : "per mile"]
    : [trimmed(kmh * 1000 / METRES[unit], 1), unit === "km" ? "km/h" : "mph"];
}
export const paceName = (kind: TrainingSession["kind"]): string => (kind === "ride" ? "Average speed" : "Average pace");
export const heartText = (bpm: Known<number>): string | null => (bpm ? `${Math.round(bpm)} bpm on average` : null);
/** How far, how fast and at what heart rate, each only where it is known. A walk or a swim (`undefined`) has no pace, and a lift goes nowhere. */
export const factsText = (kind: Known<TrainingSession["kind"]>, metres: Known<number>, ms: Known<number>, unit: DistanceUnit, bpm?: Known<number>): string[] =>
  [kind !== "lift" && metres && fromMetres(metres, unit) !== "0" ? distanceText(metres, unit) : null,
    kind === undefined ? null : pace(kind, metres, ms, unit)?.join(" "), heartText(bpm)].filter((x) => typeof x === "string");
/** The same for a workout of the log. Its time goes from start to end: the log knows no pauses. */
export const loggedFacts = (w: Workout, unit: DistanceUnit): string[] =>
  factsText(kindOf(w), w.distanceM, Date.parse(w.end) - Date.parse(w.start), unit, w.avgHrBpm);

export const timeText = (at: string, tz: string): string => inZone(at, tz, { hour: "numeric", minute: "2-digit" });
export const dayText = (at: string, tz: string): string => inZone(at, tz, { weekday: "short", month: "short", day: "numeric" });
export const timeInput = (at: Date, tz: string): string => at.toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" });
export const kindText = (kind: TrainingSession["kind"]): string => KIND_TEXT[kind];
export const titleText = (s: { kind: TrainingSession["kind"]; title: string | null }): string => s.title ?? kindText(s.kind);

export function recordedLines(s: TrainingSession, unit: DistanceUnit): string[] {
  const { details: d, tz } = s;
  return [
    `Time: ${timeText(s.startedAt, tz)} to ${s.endedAt === null ? "unknown" : timeText(s.endedAt, tz)}`,
    ...liveSets(s).map((set) => `${[`${set.exercise}, set ${setNumber(s, set.id)}`, sideText(set.side)].filter(Boolean).join(", ")}: ${setText(set)}${set.done ? "" : " (not done)"}`),
    ...(d.distanceM === null ? [] : [`Distance: ${distanceText(d.distanceM, unit)}`]),
    ...(d.rpe === null ? [] : [`Effort: ${d.rpe} of 10`]),
    ...(d.activeKcal === null ? [] : [`Active energy: ${Math.round(d.activeKcal)} kcal`]),
    ...(d.notes ? [`Notes: ${d.notes}`] : []),
  ];
}

export const detailsText = (d: Partial<SessionDetails> & { startedAt?: string; endedAt?: string }, unit: DistanceUnit, tz: string): string =>
  [
    ...(d.title ? [`name ${d.title}`] : []),
    ...(d.distanceM == null ? [] : [distanceText(d.distanceM, unit)]),
    ...(d.rpe == null ? [] : [`effort ${d.rpe}`]),
    ...(d.activeKcal == null ? [] : [`${Math.round(d.activeKcal)} kcal`]),
    ...(d.startedAt === undefined ? [] : [`start ${timeText(d.startedAt, tz)}`]),
    ...(d.endedAt === undefined ? [] : [`end ${timeText(d.endedAt, tz)}`]),
    ...(d.notes ? [`notes: ${d.notes}`] : []),
  ].join(", ");
