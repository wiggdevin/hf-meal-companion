/** What the coach remembers about the signed-in person: GET reads it, POST makes one change and answers the memory after it. */
import { adminClient } from "@/lib/server/admin";
import { changeCoachMemory, MEMORY_REQUEST_BYTES, memoryChangeSchema, readCoachMemory, readPatterns } from "@/lib/server/coach-memory";
import { errMsg } from "@/lib/server/coach-helpers";
import { enforceRateLimit, noStoreAll, readJson, requireUser } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`coach:memory:read:${userId}`, 120, 60);
  const memory = await readCoachMemory(client, userId);
  // The facts never wait for a guess that cannot be read.
  const patterns = await readPatterns(client, userId, memory).catch((e: unknown) => { console.error("coach patterns failed", { error: errMsg(e) }); return []; });
  return { memory, patterns };
});
export const POST = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`coach:memory:write:${userId}`, 60, 60);
  const change = await readJson(req, memoryChangeSchema, MEMORY_REQUEST_BYTES);
  const status = await changeCoachMemory(client, adminClient(), userId, change);
  return { status, memory: await readCoachMemory(client, userId) };
});
