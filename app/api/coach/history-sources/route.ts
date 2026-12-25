/** Resolve citation IDs against live, same-account chat rows. */
import { z } from "zod";
import { historyExcerpt } from "@/lib/coach/history-recall";
import { wordsOf } from "@/lib/coach/source";
import { HttpError, requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { assertCoachEnabled, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  sources: z.array(z.object({
    threadId: z.uuid(), messageId: z.uuid(),
    matchTerms: z.array(z.string().regex(/^[\p{L}\p{N}]{3,40}$/u)).max(8).optional(),
  })).min(1).max(4),
});

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    assertCoachEnabled();
    await enforceRateLimit(`coach:history-sources:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`coach:history-sources:${userId}`, 60, 60);
    const { sources } = await readJson(req, schema, 4096);
    const [threads, messages] = await Promise.all([
      client.from("coach_threads").select("id, title").eq("user_id", userId)
        .eq("kind", "chat").is("deleted_at", null).in("id", [...new Set(sources.map((s) => s.threadId))]),
      client.from("coach_messages").select("id, thread_id, seq, role, content, created_at")
        .eq("user_id", userId).in("id", [...new Set(sources.map((s) => s.messageId))])
        .in("role", ["user", "assistant"]),
    ]);
    if (threads.error || messages.error) {
      throw new HttpError(503, "history_unavailable", "Could not open saved evidence. Try again.");
    }
    const titleById = new Map((threads.data ?? []).map((r) => [r.id, r.title?.trim() || "Saved chat"]));
    const messageById = new Map((messages.data ?? []).map((r) => [r.id, r]));
    return Response.json({
      sources: sources.flatMap(({ threadId, messageId, matchTerms }) => {
        const row = messageById.get(messageId);
        const title = titleById.get(threadId);
        if (!row || !title || row.thread_id !== threadId) return [];
        return [{ id: row.id, threadId, seq: row.seq, role: row.role,
          excerpt: historyExcerpt(wordsOf(row), matchTerms ?? []), createdAt: row.created_at, title }];
      }),
    });
  });
}
