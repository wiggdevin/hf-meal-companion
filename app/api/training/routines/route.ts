/**
 * GET/POST /api/training/routines — JWT, 16 KB.
 *
 * GET: `{ routines: TrainingRoutine[] }` (120/min/user).
 * POST: `{ id, baseRev, name, exercises }` -> `{ routine: TrainingRoutine }` (60/min/user).
 *
 * The session check (`requireUser` + `x-smc-account`) runs first, as on every cookie route
 * (`tests/tenancy/route-account-header.test.ts`). 400 on invalid input, 409 `stale` on revision
 * conflict, 413 on oversized bodies, 429 on rate limit, 503 `unavailable` before the migration
 * (`20270120090000_jados_training_routines.sql`) is applied. Every answer is `no-store`.
 */
import { requireUser } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import {
  listTrainingRoutines,
  MAX_ROUTINE_REQUEST_BYTES,
  saveTrainingRoutine,
  trainingRoutineSaveSchema,
} from "@/lib/server/training-routines";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  let res: Response;
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:routines:read:${userId}`, 120, 60);
    res = Response.json({ routines: await listTrainingRoutines(client, userId) });
  } catch (e) {
    res = jsonError(e);
  }
  res.headers.set("Cache-Control", "no-store");
  return res;
}

export async function POST(req: Request): Promise<Response> {
  let res: Response;
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:routines:write:${userId}`, 60, 60);
    const body = await readJson(req, trainingRoutineSaveSchema, MAX_ROUTINE_REQUEST_BYTES);
    res = Response.json({ routine: await saveTrainingRoutine(client, userId, body) });
  } catch (e) {
    res = jsonError(e);
  }
  res.headers.set("Cache-Control", "no-store");
  return res;
}
