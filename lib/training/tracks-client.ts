// Online-only client for private workout routes (GET/POST/DELETE /api/training/tracks); no cache/queue.
import { accountFetch, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { RouteFileResult } from "@/lib/training/route-file";
import { MAX_TRACK_BYTES, trackSchema, trackSummary, trackSummarySchema, type Track, type TrackSummary } from "@/lib/training/track";

const ENDPOINT = "/api/training/tracks";
/** A watch writes heart rate and more next to every point, so the file can be ten times as large as the route in it. */
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const UTF8 = new TextEncoder();
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;
const byteLength = (text: string) => UTF8.encode(text).byteLength;

export type TrackParseError = "too_large" | "invalid_json" | "invalid_track" | "unreadable";
export type TrackParseResult = { ok: true; track: Track } | { ok: false; error: TrackParseError; message: string };
export type TracksRead = { state: "read"; tracks: TrackSummary[] } | { state: "offline" | "failed" };
export type TrackRead = { state: "read"; track: Track } | { state: "not_found" | "offline" | "failed" };
export type TrackDeleted = { state: "deleted" | "offline" | "failed" };
export type TrackConflictReason =
  | "healthkit_source_missing" | "healthkit_source_ambiguous" | "source_conflict" | "workout_deleted"
  | "workout_ambiguous" | "workout_mismatch" | "track_conflict" | "workout_conflict" | "conflict";
export type TrackSaved =
  | { state: "saved"; summary: TrackSummary }
  | { state: "conflict"; reason: TrackConflictReason }
  | { state: "offline" | "too_large" | "invalid" | "failed" };

const KNOWN_CONFLICTS = new Set<TrackConflictReason>([
  "healthkit_source_missing", "healthkit_source_ambiguous", "source_conflict", "workout_deleted",
  "workout_ambiguous", "workout_mismatch", "track_conflict", "workout_conflict", "conflict",
]);

export function parseTrackJson(text: string): TrackParseResult {
  if (byteLength(text) > MAX_TRACK_BYTES) return { ok: false, error: "too_large", message: "That file is larger than the 2 MiB limit." };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: "invalid_json", message: "That file is not valid JSON." }; }
  const parsed = trackSchema.safeParse(raw);
  return parsed.success ? { ok: true, track: parsed.data } : { ok: false, error: "invalid_track", message: "That file does not match the private route format." };
}

/** What is in the file decides how it is read, not its name. */
export async function parseTrackFile(file: File): Promise<RouteFileResult> {
  if (file.size > MAX_FILE_BYTES) return { ok: false, error: "too_large", message: "That file is larger than the 20 MB limit." };
  try {
    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => reject(reader.error ?? new Error("File could not be read."));
      reader.readAsText(file);
    });
    if (/^\s*</.test(text)) {
      const reader = await import("@/lib/training/route-file").catch(() => null); // The first time it comes over the network: the file is not to blame.
      return reader ? await reader.parseRouteFile(text) : { ok: false, error: "unreadable", message: "GPX and TCX files need a connection the first time. Check yours and choose the file again." };
    }
    if (text.slice(0, 14).includes(".FIT")) return { ok: false, error: "invalid_track", message: "FIT files can't be read here. Export the activity as a GPX or TCX file." };
    if (file.size > MAX_TRACK_BYTES) return { ok: false, error: "too_large", message: "That file is larger than the 2 MiB limit." };
    if (!/^\s*\{/.test(text)) return { ok: false, error: "invalid_track", message: "Choose a GPX, TCX or route JSON file." };
    return parseTrackJson(text);
  } catch { return { ok: false, error: "unreadable", message: "That file couldn't be read on this device." }; }
}

export function upsertTrackSummary(tracks: readonly TrackSummary[], summary: TrackSummary): TrackSummary[] {
  const keep = tracks.filter((row) => row.workoutId !== summary.workoutId && (row.source !== summary.source || row.id !== summary.id));
  return [summary, ...keep].sort((a, b) => Date.parse(b.start) - Date.parse(a.start)).slice(0, 30);
}

export async function readTracks(h: AccountHandle, opts: { signal?: AbortSignal } = {}): Promise<TracksRead> {
  if (offline()) return { state: "offline" };
  try {
    const res = await accountFetch(h, ENDPOINT, { cache: "no-store", signal: opts.signal }, { budget: "commit" });
    if (!res.ok) return { state: "failed" };
    const body = await accountJson<unknown>(h, res);
    if (!isObj(body) || !Array.isArray(body.tracks)) return { state: "failed" };
    const tracks: TrackSummary[] = [];
    for (const item of body.tracks) {
      const parsed = trackSummarySchema.safeParse(item);
      if (!parsed.success) return { state: "failed" };
      tracks.push(parsed.data);
    }
    return { state: "read", tracks };
  } catch (e) { rethrowAccountChanged(e); return { state: "failed" }; }
}

export async function readTrack(h: AccountHandle, workoutId: string, opts: { signal?: AbortSignal } = {}): Promise<TrackRead> {
  if (!workoutId.trim()) return { state: "failed" };
  if (offline()) return { state: "offline" };
  try {
    const res = await accountFetch(h, `${ENDPOINT}?workoutId=${encodeURIComponent(workoutId)}`, { cache: "no-store", signal: opts.signal }, { budget: "commit" });
    if (res.status === 404) return { state: "not_found" };
    if (!res.ok) return { state: "failed" };
    const body = await accountJson<unknown>(h, res);
    const parsed = isObj(body) ? trackSchema.safeParse(body.track) : null;
    return parsed?.success ? { state: "read", track: parsed.data } : { state: "failed" };
  } catch (e) { rethrowAccountChanged(e); return { state: "failed" }; }
}

async function classifyConflict(h: AccountHandle, res: Response): Promise<TrackConflictReason> {
  const body = await accountJson<unknown>(h, res).catch((e) => { rethrowAccountChanged(e); return null; });
  if (!isObj(body)) return "conflict";
  for (const field of [body.error, body.code, body.reason]) {
    if (typeof field === "string" && KNOWN_CONFLICTS.has(field.toLowerCase() as TrackConflictReason)) return field.toLowerCase() as TrackConflictReason;
  }
  const text = [body.error, body.code, body.reason, body.message].filter((v): v is string => typeof v === "string").join(" ").toLowerCase();
  return text.includes("source") ? "source_conflict" : "conflict";
}

function summaryMatchesSent(sent: Track, s: TrackSummary): boolean {
  const exp = trackSummary(sent, s.workoutId);
  return s.id === sent.id && s.source === sent.source && s.sport === sent.sport && s.tz === sent.tz
    && Date.parse(s.start) === Date.parse(sent.start) && Date.parse(s.end) === Date.parse(sent.end)
    && s.pointCount === exp.pointCount && s.distanceM === exp.distanceM && s.segmentCount === exp.segmentCount;
}

export async function saveTrack(h: AccountHandle, track: Track, opts: { signal?: AbortSignal } = {}): Promise<TrackSaved> {
  const checked = trackSchema.safeParse(track);
  if (!checked.success) return { state: "invalid" };
  const payload = JSON.stringify(checked.data);
  if (byteLength(payload) > MAX_TRACK_BYTES) return { state: "too_large" };
  if (offline()) return { state: "offline" };
  try {
    const res = await accountFetch(h, ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: payload, signal: opts.signal }, { budget: "upload" });
    if (res.status === 409) return { state: "conflict", reason: await classifyConflict(h, res) };
    if (res.status === 413) return { state: "too_large" };
    if (res.status === 400 || res.status === 422) return { state: "invalid" };
    if (!res.ok) return { state: "failed" };
    const body = await accountJson<unknown>(h, res);
    const parsed = isObj(body) ? trackSummarySchema.safeParse(body.summary) : null;
    return parsed?.success && summaryMatchesSent(checked.data, parsed.data) ? { state: "saved", summary: parsed.data } : { state: "failed" };
  } catch (e) { rethrowAccountChanged(e); return { state: "failed" }; }
}

/** One that is gone already counts as deleted, so a lost answer can be asked for again. */
export async function deleteTrack(h: AccountHandle, workoutId: string): Promise<TrackDeleted> {
  if (offline()) return { state: "offline" };
  try {
    const res = await accountFetch(h, `${ENDPOINT}?workoutId=${encodeURIComponent(workoutId)}`, { method: "DELETE" }, { budget: "commit" });
    return { state: res.ok ? "deleted" : "failed" };
  } catch (e) { rethrowAccountChanged(e); return { state: "failed" }; }
}
