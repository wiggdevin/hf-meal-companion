import { createSession, listSessions } from "@/lib/server/training-sessions";
import { MAX_REQUEST_BYTES, trainingCreateSchema } from "@/lib/training/schema";
import { requireUser, readJson, enforceRateLimit, noStoreRoute, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreRoute(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`training:user:${userId}`, 120, 60);
  return listSessions(client, userId, { detail: true });
});
export const POST = (req: Request) => route(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`training:user:${userId}`, 120, 60);
  const { start, ops } = await readJson(req, trainingCreateSchema, MAX_REQUEST_BYTES);
  return createSession(client, userId, start, ops, new Date());
}, { status: 201 });
