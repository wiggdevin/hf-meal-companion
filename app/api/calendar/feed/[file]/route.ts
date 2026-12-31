/** What a calendar app reads, signed out: the token in the address is the only key, and every address that opens nothing gets the same 404. */
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { readFeed } from "@/lib/server/calendar-feed";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { PRIVATE_NO_STORE, runPrivateNoStore } from "@/app/api/_api-route-a";
import { ICS_FILENAME } from "@/lib/ics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: Request, { params }: { params: Promise<{ file: string }> }): Promise<Response> {
  return runPrivateNoStore(async () => {
    // Generous, because a calendar company reads the calendars of many people from one address.
    await enforceRateLimit(`calendar:feed:ip:${requestIp(req)}`, 300, 60);
    const ics = await readFeed(adminClient(), (await params).file);
    if (ics === null) throw new HttpError(404, "not_found", "There is no calendar here.");
    return new Response(ics, { headers: { ...PRIVATE_NO_STORE, "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `inline; filename="${ICS_FILENAME}"`, "X-Robots-Tag": "noindex" } });
  });
}
