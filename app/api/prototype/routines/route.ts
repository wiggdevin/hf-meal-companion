/**
 * GET/POST /api/prototype/routines — JWT, 16 KB, local development only.
 *
 * GET: `{ routines: Routine[] }` (120/min/user).
 * POST: `{ id, baseRev, name, exercises }` -> `{ routine: Routine }` (60/min/user).
 *
 * Outside development a signed-in caller gets 404 before any read or write. The session check
 * (`requireUser` + `x-smc-account`) runs first, as on every cookie route
 * (`tests/tenancy/route-account-header.test.ts`). 400 on invalid input, 409 `stale` on revision
 * conflict, 413 on oversized bodies, 429 on rate limit, 503 `unavailable` before the local SQL
 * (`scripts/readiness/craft-routines.sql`) is applied. Every answer is `no-store`.
 */
import { HttpError, requireUser } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { prototypeDayAllowed } from "@/lib/server/prototype-day";
import {
  listPrototypeRoutines,
  MAX_ROUTINE_REQUEST_BYTES,
  prototypeRoutineSaveSchema,
  savePrototypeRoutine,
} from "@/lib/server/prototype-routines";
import { enforceRateLimit } from "@/lib/server/ratelimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  let res: Response;
  try {
    const { userId, client } = await requireUser(req);
    if (!prototypeDayAllowed()) throw new HttpError(404, "not_found", "Not found.");
    await enforceRateLimit(`prototype:routines:read:${userId}`, 120, 60);
    res = Response.json({ routines: await listPrototypeRoutines(client, userId) });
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
    if (!prototypeDayAllowed()) throw new HttpError(404, "not_found", "Not found.");
    await enforceRateLimit(`prototype:routines:write:${userId}`, 60, 60);
    const body = await readJson(req, prototypeRoutineSaveSchema, MAX_ROUTINE_REQUEST_BYTES);
    res = Response.json({ routine: await savePrototypeRoutine(client, userId, body) });
  } catch (e) {
    res = jsonError(e);
  }
  res.headers.set("Cache-Control", "no-store");
  return res;
}
