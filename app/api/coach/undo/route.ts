/** GET lists coach undo records; POST records an applied action's undo token. */
import { z } from "zod";
import { recordUndoSchema } from "@/lib/coach/undo-types";
import { HttpError, requireUser } from "@/lib/server/auth";
import { decodeCursor, listUndos, recordUndo } from "@/lib/server/coach-undo";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertCoachEnabled, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const optionalId = z.uuid().optional();
const optionalActionId = z.string().min(1).max(128).optional();

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    assertCoachEnabled();
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`coach:undo:list:${userId}`, 60, 60);
    const p = new URL(req.url).searchParams;
    const threadId = optionalId.safeParse(p.get("threadId") ?? undefined);
    const messageId = optionalId.safeParse(p.get("messageId") ?? undefined);
    const actionId = optionalActionId.safeParse(p.get("actionId") ?? undefined);
    const rawBefore = p.get("before");
    const before = rawBefore === null ? undefined : decodeCursor(rawBefore);
    if (!threadId.success || !messageId.success || !actionId.success || before === null) {
      throw new HttpError(400, "bad_request", "Bad undo filter.");
    }
    return Response.json(await listUndos(client, userId, {
      threadId: threadId.data, messageId: messageId.data, actionId: actionId.data, before,
    }));
  });
}

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    assertCoachEnabled();
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`coach:undo:record:${userId}`, 60, 60);
    const body = await readJson(req, recordUndoSchema, 64_000);
    return Response.json({ undo: await recordUndo(client, userId, body) });
  });
}
