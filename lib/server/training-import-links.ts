/**
 * Explicit linking between a finished training session and an imported watch workout (JADOS 05a:
 * JE-013, JE-014, JE-015). Every read and write runs through the caller's RLS client with an explicit
 * `user_id` filter; mutations run through `set_training_import_link` in one transaction.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { workoutMinutes } from "@/lib/health/workouts";
import { HttpError } from "@/lib/server/auth";
import type {
  ImportLinkMutationResult, SessionImportLinkState, WatchImportItem,
} from "@/lib/training/import-link-client";

const WINDOW_MS = 24 * 60 * 60 * 1000;
const WORKOUT_SELECT = "id, source_id, modality, title, start_time, end_time, tz, active_kcal, health_sources(kind)";

const noBadChars = z.string().refine((v) => !/[\0\p{Cs}]/u.test(v), "a character that cannot be stored");
export const importLinkRequestSchema = z.object({
  workoutId: z.uuid().transform((v) => v.toLowerCase()),
  requestId: noBadChars.trim().min(1).max(100),
});
export type ImportLinkRequest = z.infer<typeof importLinkRequestSchema>;

type SessionRow = { id: string; status: string; started_at: string; ended_at: string | null; tz: string };
type ImportWorkoutRow = {
  id: string; source_id: string | null; modality: string; title: string | null;
  start_time: string; end_time: string; tz: string; active_kcal: number | string | null;
  health_sources: { kind: string } | null;
};

const RPC_ERRORS: Record<string, { status: number; message: string }> = {
  session_not_found: { status: 404, message: "Session not found." },
  session_not_finished: { status: 409, message: "Only a finished session can link to a watch workout." },
  workout_not_found: { status: 404, message: "Watch workout not found." },
  not_an_import: { status: 422, message: "Only an imported watch workout can be linked." },
  import_already_linked: { status: 409, message: "This watch workout is already linked to another session." },
  session_already_linked: { status: 409, message: "This session is already linked to another watch workout. Unlink it first." },
  idempotency_conflict: { status: 409, message: "This request id was already used for another link change." },
};

function failed(what: string, error: { code?: string; message: string }): never {
  if (["42P01", "PGRST205", "42883", "PGRST202"].includes(error.code ?? "")) {
    throw new HttpError(503, "unavailable", "Watch workout linking is not available yet.");
  }
  const mapped = RPC_ERRORS[error.message];
  if (mapped) throw new HttpError(mapped.status, error.message, mapped.message);
  throw new Error(`${what}: ${error.message}`);
}

const num = (v: number | string | null): number | null => {
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function toItem(row: ImportWorkoutRow): WatchImportItem {
  const start = new Date(row.start_time).toISOString();
  const end = new Date(row.end_time).toISOString();
  return {
    id: row.id,
    modality: row.modality,
    title: row.title,
    start,
    end,
    tz: row.tz,
    minutes: workoutMinutes({ start, end }),
    activeKcal: num(row.active_kcal),
    source: row.health_sources?.kind ?? "unknown",
  };
}

/**
 * The current watch-workout link of one finished session, plus unlinked same-account imports within
 * one day before or after it (sorted nearest to the session's start).
 */
export async function getSessionImportLink(client: SupabaseClient, userId: string, sessionId: string):
    Promise<SessionImportLinkState> {
  const { data: sessionData, error: sessionError } = await client.from("training_sessions")
    .select("id, status, started_at, ended_at, tz")
    .eq("user_id", userId).eq("id", sessionId).maybeSingle();
  if (sessionError) failed("training_sessions read", sessionError);
  const session = sessionData as SessionRow | null;
  if (!session) throw new HttpError(404, "session_not_found", "Session not found.");
  if (session.status !== "finished") {
    throw new HttpError(409, "session_not_finished", "Only a finished session can link to a watch workout.");
  }

  const startedMs = Date.parse(session.started_at);
  const endedMs = session.ended_at ? Date.parse(session.ended_at) : startedMs;
  const fromIso = new Date(startedMs - WINDOW_MS).toISOString();
  const toIso = new Date(endedMs + WINDOW_MS).toISOString();

  const [currentLinkRes, importsRes] = await Promise.all([
    client.from("training_import_links").select("workout_id")
      .eq("user_id", userId).eq("session_id", sessionId).eq("status", "linked").maybeSingle(),
    client.from("health_workouts").select(WORKOUT_SELECT)
      .eq("user_id", userId).is("deleted_at", null)
      .gte("start_time", fromIso).lt("start_time", new Date(Date.parse(toIso) + 1).toISOString())
      .order("start_time", { ascending: true }).limit(100),
  ]);
  if (currentLinkRes.error) failed("training_import_links read", currentLinkRes.error);
  if (importsRes.error) failed("health_workouts read", importsRes.error);

  const windowImports = ((importsRes.data ?? []) as unknown as ImportWorkoutRow[])
    .filter((r) => r.source_id !== null);
  const linkedWorkoutId = (currentLinkRes.data as { workout_id: string } | null)?.workout_id ?? null;

  let linkedRow: ImportWorkoutRow | null = linkedWorkoutId
    ? windowImports.find((r) => r.id === linkedWorkoutId) ?? null : null;
  if (linkedWorkoutId && !linkedRow) {
    const { data, error } = await client.from("health_workouts").select(WORKOUT_SELECT)
      .eq("user_id", userId).eq("id", linkedWorkoutId).is("deleted_at", null).maybeSingle();
    if (error) failed("health_workouts linked read", error);
    const row = data as unknown as ImportWorkoutRow | null;
    if (row && row.source_id !== null) linkedRow = row;
  }

  const takenIds = new Set<string>();
  const candidateIds = windowImports.map((r) => r.id);
  if (candidateIds.length > 0) {
    const { data: takenData, error: takenError } = await client.from("training_import_links")
      .select("workout_id").eq("user_id", userId).eq("status", "linked").in("workout_id", candidateIds);
    if (takenError) failed("training_import_links candidates", takenError);
    for (const row of (takenData ?? []) as { workout_id: string }[]) takenIds.add(row.workout_id);
  }

  const candidates = windowImports
    .filter((r) => !takenIds.has(r.id))
    .map(toItem)
    .sort((a, b) => Math.abs(Date.parse(a.start) - startedMs) - Math.abs(Date.parse(b.start) - startedMs)
      || Date.parse(a.start) - Date.parse(b.start));

  return { linked: linkedRow ? toItem(linkedRow) : null, candidates };
}

async function mutate(client: SupabaseClient, userId: string, sessionId: string, workoutId: string,
  action: "link" | "unlink", requestId: string): Promise<ImportLinkMutationResult> {
  const { data, error } = await client.rpc("set_training_import_link", {
    p_session_id: sessionId,
    p_workout_id: workoutId,
    p_action: action,
    p_request_id: requestId,
  });
  if (error) failed(`training_import_links ${action}`, error);
  const status = data === "replayed" ? "replayed" : "applied";
  const state = await getSessionImportLink(client, userId, sessionId);
  return { status, ...state };
}

export function linkSessionImport(client: SupabaseClient, userId: string, sessionId: string,
  workoutId: string, requestId: string): Promise<ImportLinkMutationResult> {
  return mutate(client, userId, sessionId, workoutId, "link", requestId);
}

export function unlinkSessionImport(client: SupabaseClient, userId: string, sessionId: string,
  workoutId: string, requestId: string): Promise<ImportLinkMutationResult> {
  return mutate(client, userId, sessionId, workoutId, "unlink", requestId);
}
