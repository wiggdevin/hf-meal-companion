import { requireUser } from "@/lib/server/auth";
import { readCareMessages } from "@/lib/server/care-messages";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runNoStore(async () => {
    await enforceRateLimit(`care-messages:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`care-messages:${userId}`, 60, 60);
    const unread = new URL(req.url).searchParams.get("unread") === "1";
    return noStoreJson({ messages: await readCareMessages(client, userId, unread) });
  });
}
