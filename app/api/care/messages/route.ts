import { requireUser } from "@/lib/server/auth";
import { syncCareAccolades } from "@/lib/server/care-accolades";
import { readCareMessages } from "@/lib/server/care-messages";
import { resolveCareDay } from "@/lib/server/care-zone";
import { errMsg } from "@/lib/server/log-shared";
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
    const query = new URL(req.url).searchParams, unread = query.get("unread") === "1";
    // A new award comes as a message, so the open inbox looks for one first. The messages are read either way.
    if (unread) {
      try {
        const day = await resolveCareDay(client, userId, "GET /api/care/messages", query.get("date"));
        await syncCareAccolades(client, userId, day.date, day.zone);
      } catch (e) { console.warn("care messages: awards not updated", errMsg(e)); }
    }
    return noStoreJson({ messages: await readCareMessages(client, userId, unread) });
  });
}
