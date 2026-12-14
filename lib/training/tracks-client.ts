/**
 * Online-only client for private workout routes (GET and POST /api/prototype/tracks, the local demo).
 * Nothing is cached or queued here: every list or route preview is read fresh (`cache: "no-store"`),
 * validated with `lib/training/track.ts`, and bound to the caller's `AccountHandle`.
 */
import { accountFetch, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import {
  MAX_TRACK_BYTES,
  trackSchema,
  trackSummary,
  trackSummarySchema,
  type Track,
  type TrackSummary,
} from "@/lib/training/track";

const ENDPOINT = "/api/prototype/tracks";
const UTF8 = new TextEncoder();

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;

const byteLength = (text: string): number => UTF8.encode(text).byteLength;

export type TrackParseError = "private_file" | "too_large" | "invalid_json" | "invalid_track" | "unreadable";
export type TrackParseResult =
  | { ok: true; track: Track }
  | { ok: false; error: TrackParseError; message: string };

/** Parse and validate raw JSON text against the private track format and 2 MiB size cap. */
export function parseTrackJson(text: string): TrackParseResult {
  if (byteLength(text) > MAX_TRACK_BYTES) {
    return { ok: false, error: "too_large", message: "That file is larger than the 2 MiB limit." };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "invalid_json", message: "That file is not valid JSON." };
  }
  const parsed = trackSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: "invalid_track", message: "That file does not match the private route format." };
  }
  return { ok: true, track: parsed.data };
}

function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("File could not be read."));
    reader.readAsText(blob);
  });
}

/** Read and validate a local sample JSON file without sending anything over the network. */
export async function parseTrackFile(file: File): Promise<TrackParseResult> {
  // Prevent an accidental pick from the iPhone Files sheet. The name alone cannot prove a sample is synthetic.
  if (/^PRIVATE-/i.test(file.name)) {
    return { ok: false, error: "private_file", message: "Keep personal routes on your phone. Choose a synthetic sample for this shared demo." };
  }
  if (file.size > MAX_TRACK_BYTES) {
    return { ok: false, error: "too_large", message: "That file is larger than the 2 MiB limit." };
  }
  let text: string;
  try {
    text = await readBlobText(file);
  } catch {
    return { ok: false, error: "unreadable", message: "That file couldn't be read on this device." };
  }
  return parseTrackJson(text);
}

/** Merge a saved summary into the current list so a duplicate/replay response leaves only one row. */
export function upsertTrackSummary(tracks: readonly TrackSummary[], summary: TrackSummary): TrackSummary[] {
  const keep = tracks.filter((row) => row.workoutId !== summary.workoutId &&
    (row.source !== summary.source || row.id !== summary.id));
  return [summary, ...keep].sort((a, b) => Date.parse(b.start) - Date.parse(a.start)).slice(0, 30);
}

export type TracksRead =
  | { state: "read"; tracks: TrackSummary[] }
  | { state: "offline" | "failed" };

/** List the account's private route summaries. One unreadable row fails the whole answer. */
export async function readTracks(
  h: AccountHandle,
  opts: { signal?: AbortSignal } = {},
): Promise<TracksRead> {
  if (offline()) return { state: "offline" };
  try {
    const res = await accountFetch(
      h,
      ENDPOINT,
      { cache: "no-store", signal: opts.signal },
      { budget: "commit" },
    );
    if (!res.ok) return { state: "failed" };
    const body = await accountJson<unknown>(h, res);
    if (!isObject(body) || !Array.isArray(body.tracks)) return { state: "failed" };
    const tracks: TrackSummary[] = [];
    for (const item of body.tracks) {
      const parsed = trackSummarySchema.safeParse(item);
      if (!parsed.success) return { state: "failed" };
      tracks.push(parsed.data);
    }
    return { state: "read", tracks };
  } catch (e) {
    rethrowAccountChanged(e);
    return { state: "failed" };
  }
}

export type TrackRead =
  | { state: "read"; track: Track }
  | { state: "not_found" | "offline" | "failed" };

/** Fetch one saved private route by `workoutId` on demand, with no cache. */
export async function readTrack(
  h: AccountHandle,
  workoutId: string,
  opts: { signal?: AbortSignal } = {},
): Promise<TrackRead> {
  if (workoutId.trim() === "") return { state: "failed" };
  if (offline()) return { state: "offline" };
  try {
    const res = await accountFetch(
      h,
      `${ENDPOINT}?workoutId=${encodeURIComponent(workoutId)}`,
      { cache: "no-store", signal: opts.signal },
      { budget: "commit" },
    );
    if (res.status === 404) return { state: "not_found" };
    if (!res.ok) return { state: "failed" };
    const body = await accountJson<unknown>(h, res);
    if (!isObject(body)) return { state: "failed" };
    const parsed = trackSchema.safeParse(body.track);
    return parsed.success ? { state: "read", track: parsed.data } : { state: "failed" };
  } catch (e) {
    rethrowAccountChanged(e);
    return { state: "failed" };
  }
}

export type TrackConflictReason =
  | "healthkit_source_missing"
  | "healthkit_source_ambiguous"
  | "source_conflict"
  | "workout_deleted"
  | "workout_ambiguous"
  | "workout_mismatch"
  | "track_conflict"
  | "workout_conflict"
  | "conflict";

export type TrackSaved =
  | { state: "saved"; summary: TrackSummary }
  | { state: "conflict"; reason: TrackConflictReason }
  | { state: "offline" | "too_large" | "invalid" | "failed" };

const KNOWN_CONFLICTS = new Set<TrackConflictReason>([
  "healthkit_source_missing",
  "healthkit_source_ambiguous",
  "source_conflict",
  "workout_deleted",
  "workout_ambiguous",
  "workout_mismatch",
  "track_conflict",
  "workout_conflict",
  "conflict",
]);

async function classifyConflict(h: AccountHandle, res: Response): Promise<TrackConflictReason> {
  let body: unknown = null;
  try {
    body = await accountJson<unknown>(h, res);
  } catch (e) {
    rethrowAccountChanged(e);
    return "conflict";
  }
  if (!isObject(body)) return "conflict";
  for (const field of [body.error, body.code, body.reason]) {
    if (typeof field === "string") {
      const normalized = field.toLowerCase() as TrackConflictReason;
      if (KNOWN_CONFLICTS.has(normalized)) return normalized;
    }
  }
  const text = [body.error, body.code, body.reason, body.message]
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .toLowerCase();
  return text.includes("source") ? "source_conflict" : "conflict";
}

function summaryMatchesSent(sent: Track, summary: TrackSummary): boolean {
  const expected = trackSummary(sent, summary.workoutId);
  return (
    summary.id === sent.id
    && summary.source === sent.source
    && summary.sport === sent.sport
    && summary.tz === sent.tz
    && Date.parse(summary.start) === Date.parse(sent.start)
    && Date.parse(summary.end) === Date.parse(sent.end)
    && summary.pointCount === expected.pointCount
    && summary.distanceM === expected.distanceM
    && summary.segmentCount === expected.segmentCount
  );
}

/** Save a validated raw `Track` to `/api/prototype/tracks`. Replaying the same track is idempotent. */
export async function saveTrack(
  h: AccountHandle,
  track: Track,
  opts: { signal?: AbortSignal } = {},
): Promise<TrackSaved> {
  const checked = trackSchema.safeParse(track);
  if (!checked.success) return { state: "invalid" };
  const sent = checked.data;
  const payload = JSON.stringify(sent);
  if (byteLength(payload) > MAX_TRACK_BYTES) return { state: "too_large" };
  if (offline()) return { state: "offline" };
  try {
    const res = await accountFetch(
      h,
      ENDPOINT,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: payload,
        signal: opts.signal,
      },
      { budget: "upload" },
    );
    if (res.status === 409) return { state: "conflict", reason: await classifyConflict(h, res) };
    if (res.status === 413) return { state: "too_large" };
    if (res.status === 400 || res.status === 422) return { state: "invalid" };
    if (!res.ok) return { state: "failed" };
    const body = await accountJson<unknown>(h, res);
    if (!isObject(body)) return { state: "failed" };
    const parsed = trackSummarySchema.safeParse(body.summary);
    if (!parsed.success || !summaryMatchesSent(sent, parsed.data)) return { state: "failed" };
    return { state: "saved", summary: parsed.data };
  } catch (e) {
    rethrowAccountChanged(e);
    return { state: "failed" };
  }
}
