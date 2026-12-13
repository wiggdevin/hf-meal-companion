/**
 * GET/POST /api/training/sessions — JWT, 1 MB, 120/min/user (JADOS 05a).
 *
 * GET: the account's live session (`active`, or null) and its newest finished ones (`recent`).
 * POST starts a session with the id the client made, plus any operations it already queued
 * (lib/training/schema.ts `trainingCreateSchema`). A retry answers with the same session. 409
 * `active_session` when another session is live: read it with GET, then resume, finish or discard it.
 */
import { requireUser } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { createSession, listSessions } from "@/lib/server/training-sessions";
import { trainingCreateSchema } from "@/lib/training/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A whole offline session can arrive in one request. */
const MAX_BYTES = 1024 * 1024;

export async function GET(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:user:${userId}`, 120, 60);
    return Response.json(await listSessions(client, userId), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:user:${userId}`, 120, 60);
    const { start, ops } = await readJson(req, trainingCreateSchema, MAX_BYTES);
    return Response.json(await createSession(client, userId, start, ops, new Date()), { status: 201 });
  } catch (e) {
    return jsonError(e);
  }
}
