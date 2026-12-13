/**
 * GET/POST/DELETE /api/training/sessions/[id]/import-link — JWT, 8 KB, 120/min/user (JADOS 05a).
 *
 * Explicit linking between one finished training session and one watch-imported workout of the same
 * account. Online-only: retries with the same `requestId` replay without changing state twice.
 */
import { requireUser } from "@/lib/server/auth";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import {
  getSessionImportLink, importLinkRequestSchema, linkSessionImport, unlinkSessionImport,
} from "@/lib/server/training-import-links";
import { parseUuid } from "@/lib/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 8 * 1024;
const NO_STORE = { headers: { "Cache-Control": "no-store" } };
type Context = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Context): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:user:${userId}`, 120, 60);
    const id = parseUuid((await ctx.params).id, "session id");
    return Response.json(await getSessionImportLink(client, userId, id), NO_STORE);
  } catch (e) {
    return jsonError(e);
  }
}

export async function POST(req: Request, ctx: Context): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:user:${userId}`, 120, 60);
    const id = parseUuid((await ctx.params).id, "session id");
    const { workoutId, requestId } = await readJson(req, importLinkRequestSchema, MAX_BYTES);
    return Response.json(await linkSessionImport(client, userId, id, workoutId, requestId), NO_STORE);
  } catch (e) {
    return jsonError(e);
  }
}

export async function DELETE(req: Request, ctx: Context): Promise<Response> {
  try {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:user:${userId}`, 120, 60);
    const id = parseUuid((await ctx.params).id, "session id");
    const { workoutId, requestId } = await readJson(req, importLinkRequestSchema, MAX_BYTES);
    return Response.json(await unlinkSessionImport(client, userId, id, workoutId, requestId), NO_STORE);
  } catch (e) {
    return jsonError(e);
  }
}
