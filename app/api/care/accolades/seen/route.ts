import { careAccoladesSeenRequestSchema } from "@/lib/care/contract";
import { requireUser } from "@/lib/server/auth";
import { markCareAccoladesSeen } from "@/lib/server/care-accolades";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await enforceRateLimit(`care-accolades-seen:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`care-accolades-seen:${userId}`, 30, 60);
    const body = await readJson(req, careAccoladesSeenRequestSchema, 2 * 1024);
    return noStoreJson({ marked: await markCareAccoladesSeen(client, userId, body.keys) });
  });
}
