import type { DistanceUnit } from "@/lib/training/device-prefs";
import { dayText, distanceText, lengthText, timeText } from "@/lib/training/figures";
import type { Track, TrackSummary } from "@/lib/training/track";
import type { TrackConflictReason, TrackSaved, TracksRead } from "@/lib/training/tracks-client";

export type ListState = TracksRead | { state: "unread" | "reading" };

export type Candidate = {
  track: Track;
  summary: TrackSummary;
  origin: "file" | "example";
};

export type SaveTrouble =
  | Exclude<TrackSaved["state"], "saved" | "conflict">
  | TrackConflictReason;

export type SelectedState =
  | { state: "reading"; summary: TrackSummary }
  | { state: "read"; summary: TrackSummary; track: Track }
  | { state: "offline" | "not_found" | "failed"; summary: TrackSummary };

export const SPORT_LABEL: Record<Track["sport"], string> = {
  run: "Run",
  ride: "Ride",
};

export const SOURCE_LABEL: Record<Track["source"], string> = {
  healthkit: "Apple Health",
  recorder: "Recorder",
};

export const SAVE_TROUBLE: Record<
  SaveTrouble,
  { tone: "attention" | "error"; title: string; body: string; refresh?: boolean }
> = {
  offline: {
    tone: "attention",
    title: "Saving a route needs a connection",
    body: "Your preview is still here. Save again when you are back online.",
  },
  healthkit_source_missing: {
    tone: "attention",
    title: "Apple Health source needed",
    body: "Connect an active Apple Health source before saving this route. Nothing was saved.",
  },
  healthkit_source_ambiguous: {
    tone: "attention",
    title: "More than one Apple Health source is active",
    body: "Keep one active Apple Health source connected before saving this route. Nothing was saved.",
  },
  source_conflict: {
    tone: "error",
    title: "This route conflicts with your connected source",
    body: "Nothing was overwritten. Check your connected source and saved routes.",
    refresh: true,
  },
  workout_deleted: {
    tone: "attention",
    title: "This workout was deleted",
    body: "A deleted workout cannot be restored by saving this route again. Nothing was saved.",
    refresh: true,
  },
  workout_ambiguous: {
    tone: "attention",
    title: "More than one Apple Health workout matches",
    body: "This route couldn't be matched to a single Apple Health workout. Nothing was saved.",
    refresh: true,
  },
  workout_mismatch: {
    tone: "attention",
    title: "This route doesn't match the existing Apple Health workout",
    body: "Nothing was overwritten. Check the saved activity before trying again.",
    refresh: true,
  },
  track_conflict: {
    tone: "attention",
    title: "A different route is already saved for this activity",
    body: "Nothing was overwritten. Refresh the list to check what is saved.",
    refresh: true,
  },
  workout_conflict: {
    tone: "attention",
    title: "Another workout is already saved for this recording",
    body: "Nothing was overwritten. Refresh the list to check what is saved.",
    refresh: true,
  },
  conflict: {
    tone: "attention",
    title: "Your account already holds a different route for this activity",
    body: "Nothing was overwritten. Refresh the list to check what is saved.",
    refresh: true,
  },
  too_large: {
    tone: "error",
    title: "This route is larger than the 2 MiB limit",
    body: "Choose a smaller route file. Nothing was saved.",
  },
  invalid: {
    tone: "error",
    title: "This route file was not accepted",
    body: "Check that the file matches the private route format. Nothing was saved.",
  },
  failed: {
    tone: "error",
    title: "We couldn't confirm that this route was saved",
    body: "Your preview is still here. You can try saving again without creating a second route.",
  },
};

export function durationMsOf(summary: Pick<TrackSummary, "start" | "end">): number {
  const ms = Date.parse(summary.end) - Date.parse(summary.start);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

export function recordedLabel(summary: Pick<TrackSummary, "start" | "tz">): string {
  try {
    return `${dayText(summary.start, summary.tz)}, ${timeText(summary.start, summary.tz)}`;
  } catch {
    return `${dayText(summary.start, "UTC")}, ${timeText(summary.start, "UTC")}`;
  }
}

export function traceAriaLabel(summary: TrackSummary, unit: DistanceUnit): string {
  const segments = `${summary.segmentCount} ${summary.segmentCount === 1 ? "segment" : "segments"}`;
  return `${SPORT_LABEL[summary.sport]} route trace, ${distanceText(summary.distanceM, unit)}, `
    + `${lengthText(durationMsOf(summary))}, ${SOURCE_LABEL[summary.source]}, ${segments}`;
}
