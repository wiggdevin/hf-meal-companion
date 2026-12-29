/** GET (transcript + clear latest unread mark), PATCH (rename), DELETE (tombstone) for one coach thread. */
import { z } from "zod";
import { toMessageView } from "@/lib/coach/message-view";
import { seqCeiling } from "@/lib/coach/thread-paging";
import { HttpError, requireUser } from "@/lib/server/auth";
import { deleteChatThread, renameChatThread } from "@/lib/server/coach-threads";
import { withCurrentVerdicts } from "@/lib/server/stale-drafts";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { parseLimit, parseUuid } from "@/lib/server/validate";
import { assertCoachEnabled, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const renameSchema = z.object({ title: z.string().trim().min(1).max(80) });

async function authorized(req: Request, ctx: Ctx) {
  assertCoachEnabled();
  await enforceRateLimit(`coach:thread:pre:ip:${requestIp(req)}`, 120, 60);
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`coach:thread:${userId}`, 60, 60);
  return { userId, client, id: parseUuid((await ctx.params).id, "thread id") };
}

export async function GET(req: Request, ctx: Ctx): Promise<Response> {
  return runRoute(async () => {
    const { userId, client, id } = await authorized(req, ctx);
    const url = new URL(req.url);
    const before = seqCeiling(url.searchParams.get("before"));
    const limit = parseLimit(url.searchParams.get("limit"), { max: 50, fallback: 50 });
    const thread = await client.from("coach_threads")
      .select("id, title, kind, last_message_at, unread_at").eq("user_id", userId).eq("id", id)
      .is("deleted_at", null).maybeSingle();
    if (thread.error || !thread.data) throw new HttpError(404, "not_found", "No such thread.");
    const { unread_at: unreadAt, ...threadView } = thread.data as {
      id: string; title: string | null; kind: string; last_message_at: string | null; unread_at: string | null;
    };
    let cleared = true;
    if (unreadAt && url.searchParams.get("before") === null) {
      const write = await client.from("coach_threads").update({ unread_at: null })
        .eq("user_id", userId).eq("id", id).lte("unread_at", unreadAt);
      if (write.error) { console.error("coach thread unread clear failed", { id }); cleared = false; }
    }
    const messages = await client.from("coach_messages")
      .select("id, role, content, seq, created_at, tool_calls, model_id, ai_call_id, deflected")
      .eq("thread_id", id).lt("seq", before).order("seq", { ascending: false }).limit(limit);
    if (messages.error) throw new HttpError(500, "internal", "Could not read the transcript.");
    return Response.json({
      thread: threadView,
      messages: (await withCurrentVerdicts(client, userId, (messages.data ?? []).slice().reverse())).map(toMessageView),
      cleared,
    });
  });
}

export async function DELETE(req: Request, ctx: Ctx): Promise<Response> {
  return runRoute(async () => {
    const { userId, client, id } = await authorized(req, ctx);
    await deleteChatThread(client, userId, id);
    return Response.json({ ok: true });
  });
}

export async function PATCH(req: Request, ctx: Ctx): Promise<Response> {
  return runRoute(async () => {
    const { userId, client, id } = await authorized(req, ctx);
    const body = await readJson(req, renameSchema, 4 * 1024);
    return Response.json(await renameChatThread(client, userId, id, body.title));
  });
}
