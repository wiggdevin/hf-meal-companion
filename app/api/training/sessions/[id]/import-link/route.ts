import {
  getSessionImportLink, importLinkRequestSchema, linkSessionImport, unlinkSessionImport,
} from "@/lib/server/training-import-links";
import { requireUser, readJson, enforceRateLimit, parseUuid, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
async function open(req: Request, ctx: Context) {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`training:user:${userId}`, 120, 60);
  return { userId, client, id: parseUuid((await ctx.params).id, "session id") };
}
export const GET = (req: Request, ctx: Context) => noStoreRoute(async () => {
  const { userId, client, id } = await open(req, ctx);
  return getSessionImportLink(client, userId, id);
});
export const POST = (req: Request, ctx: Context) => noStoreRoute(async () => {
  const { userId, client, id } = await open(req, ctx);
  const { workoutId, requestId } = await readJson(req, importLinkRequestSchema, 8 * 1024);
  return linkSessionImport(client, userId, id, workoutId, requestId);
});
export const DELETE = (req: Request, ctx: Context) => noStoreRoute(async () => {
  const { userId, client, id } = await open(req, ctx);
  const { workoutId, requestId } = await readJson(req, importLinkRequestSchema, 8 * 1024);
  return unlinkSessionImport(client, userId, id, workoutId, requestId);
});
