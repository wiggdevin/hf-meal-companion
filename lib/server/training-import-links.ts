/** Explicit links between finished training sessions and imported watch workouts (caller RLS + `set_training_import_link`). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { workoutMinutes } from "@/lib/health/workouts";
import { HttpError } from "@/lib/server/auth";
import { finiteNum, isMissingSchema, lowerUuidSchema, safeText, toIso } from "@/lib/server/training-shared";
import type { ImportLinkMutationResult, SessionImportLinkState, WatchImportItem } from "@/lib/training/import-link-client";

const WINDOW_MS = 86_400_000, WORKOUT_SELECT = "id, source_id, vendor_workout_id, modality, title, start_time, end_time, tz, active_kcal, avg_hr_bpm, health_sources(kind)";
export const importLinkRequestSchema = z.object({ workoutId: lowerUuidSchema, requestId: safeText("a character that cannot be stored").trim().min(1).max(100) });
type SessionRow = { id: string; status: string; started_at: string; ended_at: string | null; tz: string };
type ImportWorkoutRow = {
  id: string; source_id: string | null; vendor_workout_id?: string | null; modality: string; title: string | null; start_time: string;
  end_time: string; tz: string; active_kcal: number | string | null; avg_hr_bpm: number | string | null; health_sources: { kind: string } | null;
};
const RPC_ERRORS: Record<string, [number, string]> = {
  session_not_found: [404, "Session not found."],
  session_not_finished: [409, "Only a finished session can link to a watch workout."],
  workout_not_found: [404, "Watch workout not found."],
  not_an_import: [422, "Only an imported watch workout can be linked."],
  import_already_linked: [409, "This watch workout is already linked to another session."],
  session_already_linked: [409, "This session is already linked to another watch workout. Unlink it first."],
  idempotency_conflict: [409, "This request id was already used for another link change."],
};
const q = <T,>(res: { data: T; error: { code?: string; message: string } | null }, what: string): T => {
  if (!res.error) return res.data;
  if (isMissingSchema(res.error.code, true)) throw new HttpError(503, "unavailable", "Watch workout linking is not available yet.");
  const mapped = RPC_ERRORS[res.error.message];
  if (mapped) throw new HttpError(mapped[0], res.error.message, mapped[1]);
  throw new Error(`${what}: ${res.error.message}`);
};
const toItem = (r: ImportWorkoutRow): WatchImportItem => {
  const start = toIso(r.start_time), end = toIso(r.end_time);
  return {
    id: r.id, modality: r.modality, title: r.title, start, end, tz: r.tz,
    minutes: workoutMinutes({ start, end }), activeKcal: finiteNum(r.active_kcal), avgHrBpm: finiteNum(r.avg_hr_bpm), source: r.health_sources?.kind ?? "unknown",
  };
};
export async function getSessionImportLink(client: SupabaseClient, userId: string, sessionId: string): Promise<SessionImportLinkState> {
  const session = q(await client.from("training_sessions").select("id, status, started_at, ended_at, tz")
    .eq("user_id", userId).eq("id", sessionId).maybeSingle(), "training_sessions read") as SessionRow | null;
  if (!session) throw new HttpError(404, "session_not_found", "Session not found.");
  if (session.status !== "finished") throw new HttpError(409, "session_not_finished", "Only a finished session can link to a watch workout.");
  const ms = Date.parse, startedMs = ms(session.started_at), endedMs = session.ended_at ? ms(session.ended_at) : startedMs;
  const [linkRes, importsRes] = await Promise.all([
    client.from("training_import_links").select("workout_id").eq("user_id", userId).eq("session_id", sessionId).eq("status", "linked").maybeSingle(),
    client.from("health_workouts").select(WORKOUT_SELECT).eq("user_id", userId).is("deleted_at", null)
      .gte("start_time", new Date(startedMs - WINDOW_MS).toISOString()).lt("start_time", new Date(endedMs + WINDOW_MS + 1).toISOString()).order("start_time", { ascending: true }).limit(100),
  ]);
  const linkedWorkoutId = (q(linkRes, "training_import_links read") as { workout_id: string } | null)?.workout_id ?? null;
  const windowImports = ((q(importsRes, "health_workouts read") ?? []) as unknown as ImportWorkoutRow[]).filter((r) => r.source_id !== null);
  let linkedRow: ImportWorkoutRow | null = linkedWorkoutId ? windowImports.find((r) => r.id === linkedWorkoutId) ?? null : null;
  if (linkedWorkoutId && !linkedRow) {
    const row = q(await client.from("health_workouts").select(WORKOUT_SELECT).eq("user_id", userId)
      .eq("id", linkedWorkoutId).is("deleted_at", null).maybeSingle(), "health_workouts linked read") as unknown as ImportWorkoutRow | null;
    if (row?.source_id !== null && row) linkedRow = row;
  }
  const takenIds = new Set<string>(), candidateIds = windowImports.map((r) => r.id);
  if (candidateIds.length > 0) {
    const taken = q(await client.from("training_import_links").select("workout_id")
      .eq("user_id", userId).eq("status", "linked").in("workout_id", candidateIds), "training_import_links candidates") ?? [];
    for (const row of taken as { workout_id: string }[]) takenIds.add(row.workout_id);
  }
  // Two sources can each hold a row of one Apple Health workout: it is offered once, and taken when either row is.
  const workoutOf = (r: ImportWorkoutRow) => r.vendor_workout_id ?? r.id;
  const seen = new Set(windowImports.filter((r) => takenIds.has(r.id)).map(workoutOf));
  const candidates = windowImports.filter((r) => !seen.has(workoutOf(r)) && seen.add(workoutOf(r))).map(toItem)
    .sort((a, b) => Math.abs(ms(a.start) - startedMs) - Math.abs(ms(b.start) - startedMs) || ms(a.start) - ms(b.start));
  return { linked: linkedRow ? toItem(linkedRow) : null, candidates };
}
async function mutate(
  client: SupabaseClient, userId: string, sessionId: string, workoutId: string, action: "link" | "unlink", requestId: string,
): Promise<ImportLinkMutationResult> {
  const data = q(await client.rpc("set_training_import_link", {
    p_session_id: sessionId, p_workout_id: workoutId, p_action: action, p_request_id: requestId,
  }), `training_import_links ${action}`);
  return { status: data === "replayed" ? "replayed" : "applied", ...(await getSessionImportLink(client, userId, sessionId)) };
}
export const linkSessionImport = (c: SupabaseClient, uid: string, sid: string, wid: string, rid: string) =>
  mutate(c, uid, sid, wid, "link", rid);
export const unlinkSessionImport = (c: SupabaseClient, uid: string, sid: string, wid: string, rid: string) =>
  mutate(c, uid, sid, wid, "unlink", rid);
