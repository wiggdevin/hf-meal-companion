/** GET|POST /api/support/review — for the accounts in SUPPORT_REVIEWER_USER_IDS; for anyone else it does not exist. */
import { z } from "zod";
import { privateNoStoreJson, runPrivateNoStore } from "@/app/api/_api-route-a";
import { adminClient } from "@/lib/server/admin";
import { requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertSupportReviewer, closeMessage, countOpenMessages, listMessages, SUPPORT_PAGE } from "@/lib/server/support/inbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const closeSchema = z.object({ id: z.string().uuid().toLowerCase(), closed: z.boolean() }).strict();

/** `show`: open (default), closed, or count, which reads no message. */
export async function GET(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    const { userId } = await requireUser(req);
    assertSupportReviewer(userId);
    await enforceRateLimit(`support:review:${userId}`, 120, 60);
    const q = new URL(req.url).searchParams, show = q.get("show");
    if (show === "count") return privateNoStoreJson({ open: await countOpenMessages(adminClient()) });
    return privateNoStoreJson(await listMessages(adminClient(), userId, show === "closed", Number.parseInt(q.get("take") ?? "", 10) || SUPPORT_PAGE));
  });
}

export async function POST(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    const { userId } = await requireUser(req);
    assertSupportReviewer(userId);
    await enforceRateLimit(`support:review:write:${userId}`, 120, 60);
    const { id, closed } = await readJson(req, closeSchema, 256);
    await closeMessage(adminClient(), userId, id, closed);
    return privateNoStoreJson({ ok: true });
  });
}
