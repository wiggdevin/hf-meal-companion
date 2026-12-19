// Pure formatting and parsing for training session figures. Unknown stays "Unknown", never 0.
import type { SessionDetails, TrainingSession, TrainingSet } from "@/lib/training/schema";
import { liveSets, setNumber } from "@/lib/training/shared";
import type { DistanceUnit } from "@/lib/training/device-prefs";

export const UNKNOWN = "Unknown";
const METRES: Record<DistanceUnit, number> = { km: 1000, mi: 1609.344 };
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
