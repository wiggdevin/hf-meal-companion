/**
 * The figures of a training session as words, and typed text as figures. Pure. A figure nobody gave
 * reads "unknown": never 0, and never an estimate.
 */
import type { SessionDetails, TrainingSession, TrainingSet } from "@/lib/training/schema";
import { liveSets, setNumber } from "@/lib/training/shared";
import type { DistanceUnit } from "@/lib/training/device-prefs";

export const UNKNOWN = "Unknown";
const METRES: Record<DistanceUnit, number> = { km: 1000, mi: 1609.344 };

/** `value` null with `valid` is an empty field: the person left it out. */
export type Typed = { value: number | null; valid: boolean };

/**
 * A typed number between `min` and `max`, in steps of `step`. A comma is a decimal mark ("62,5"), but
 * "1,000" could be a thousand or one: it is refused, never guessed.
 */
export function parseFigure(text: string, { min, max, step }: { min: number; max: number; step?: number }): Typed {
  const clean = text.trim();
  if (clean === "") return { value: null, valid: true };
  if (!/^\d+([.,]\d*)?$/.test(clean) || /,\d{3}$/.test(clean)) return { value: null, valid: false };
  const value = Number(clean.replace(",", "."));
  const valid = value >= min && value <= max && (step === undefined || Number.isInteger(value / step));
  return { value: valid ? value : null, valid };
}

const trimmed = (n: number, digits = 2) => String(Number(n.toFixed(digits)));

type Figures = Pick<TrainingSet, "load" | "unit" | "reps">;

export function loadText(set: Pick<TrainingSet, "load" | "unit" | "bodyweight">): string {
  const weight = set.load === null ? null : `${trimmed(Math.abs(set.load))} ${set.unit}`;
  if (!set.bodyweight) return weight ?? "load unknown";
  if (weight === null || set.load === 0) return "bodyweight";
  return (set.load as number) < 0 ? `bodyweight with ${weight} of help` : `bodyweight + ${weight}`;
}

export function repsText(reps: number | null): string {
  return reps === null ? "reps unknown" : `${reps} ${reps === 1 ? "rep" : "reps"}`;
}

/** "60 kg, 8 reps, effort 7". An effort nobody gave is left out here; the review names it. */
export function setText(set: Figures & Pick<TrainingSet, "rpe" | "bodyweight">): string {
  return [loadText(set), repsText(set.reps), ...(set.rpe === null ? [] : [`effort ${set.rpe}`])].join(", ");
}

export const sideText = (side: TrainingSet["side"]): string => (side === null ? "" : side === "left" ? "left" : "right");

/** "12:05", "1:02:05". */
export function clockText(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const [h, m, rest] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(rest)}` : `${m}:${two(rest)}`;
}

/** "1 h 2 min 5 s": the spoken form of a length of time. */
export function lengthText(ms: number): string {
  const s = Math.round(ms / 1000);
  const parts = [[Math.floor(s / 3600), "h"], [Math.floor((s % 3600) / 60), "min"], [s % 60, "s"]] as const;
  return parts.filter(([n]) => n > 0).map(([n, u]) => `${n} ${u}`).join(" ") || "0 s";
}

/** To the centimetre, so 3.1 miles reads back as 3.1. */
export const toMetres = (value: number, unit: DistanceUnit): number => Math.round(value * METRES[unit] * 100) / 100;
export const fromMetres = (metres: number, unit: DistanceUnit): string => trimmed(metres / METRES[unit]);
export const distanceText = (metres: number | null, unit: DistanceUnit): string =>
  (metres === null ? UNKNOWN : `${fromMetres(metres, unit)} ${unit}`);

const inZone = (at: string, tz: string, options: Intl.DateTimeFormatOptions) =>
  new Date(at).toLocaleString("en-US", { timeZone: tz, ...options });
export const timeText = (at: string, tz: string): string => inZone(at, tz, { hour: "numeric", minute: "2-digit" });
export const dayText = (at: string, tz: string): string => inZone(at, tz, { weekday: "short", month: "short", day: "numeric" });
/** "14:05" for a time input. */
export const timeInput = (at: Date, tz: string): string =>
  at.toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" });

const KIND_TEXT: Record<TrainingSession["kind"], string> = { lift: "Lift", run: "Run", ride: "Ride" };
export const kindText = (kind: TrainingSession["kind"]): string => KIND_TEXT[kind];
export const titleText = (s: { kind: TrainingSession["kind"]; title: string | null }): string =>
  s.title ?? kindText(s.kind);

/** Everything recorded in a session, one line each, for when there is no other place left to read it. */
export function recordedLines(s: TrainingSession, unit: DistanceUnit): string[] {
  const { details: d, tz } = s;
  return [
    `Time: ${timeText(s.startedAt, tz)} to ${s.endedAt === null ? "unknown" : timeText(s.endedAt, tz)}`,
    ...liveSets(s).map((set) => `${[`${set.exercise}, set ${setNumber(s, set.id)}`, sideText(set.side)].filter(Boolean).join(", ")}: `
      + `${setText(set)}${set.done ? "" : " (not done)"}`),
    ...(d.distanceM === null ? [] : [`Distance: ${distanceText(d.distanceM, unit)}`]),
    ...(d.rpe === null ? [] : [`Effort: ${d.rpe} of 10`]),
    ...(d.activeKcal === null ? [] : [`Active energy: ${Math.round(d.activeKcal)} kcal`]),
    ...(d.notes ? [`Notes: ${d.notes}`] : []),
  ];
}

/** The figures of a change to the session itself: "effort 7, 300 kcal". What it did not name is left out. */
export function detailsText(d: Partial<SessionDetails> & { startedAt?: string; endedAt?: string }, unit: DistanceUnit,
  tz: string): string {
  return [
    ...(d.title ? [`name ${d.title}`] : []),
    ...(d.distanceM == null ? [] : [distanceText(d.distanceM, unit)]),
    ...(d.rpe == null ? [] : [`effort ${d.rpe}`]),
    ...(d.activeKcal == null ? [] : [`${Math.round(d.activeKcal)} kcal`]),
    ...(d.startedAt === undefined ? [] : [`start ${timeText(d.startedAt, tz)}`]),
    ...(d.endedAt === undefined ? [] : [`end ${timeText(d.endedAt, tz)}`]),
    ...(d.notes ? [`notes: ${d.notes}`] : []),
  ].join(", ");
}
