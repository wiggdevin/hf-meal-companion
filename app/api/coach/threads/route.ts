/** GET lists or searches coach threads; POST creates one. */
import { z } from "zod";
import { HttpError, requireUser } from "@/lib/server/auth";
import { searchChatThreads } from "@/lib/server/coach-threads";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { assertCoachEnabled, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createSchema = z.object({ title: z.string().min(1).max(80).optional() });
const searchQuerySchema = z.string().trim().min(3).max(100);

async function authorized(req: Request) {
  assertCoachEnabled();
  await enforceRateLimit(`coach:threads:pre:ip:${requestIp(req)}`, 120, 60);
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`coach:threads:${userId}`, 60, 60);
  return { userId, client };
}

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    const { userId, client } = await authorized(req);
    const q = new URL(req.url).searchParams.get("q");
    if (q !== null) {
      const parsed = searchQuerySchema.safeParse(q);
      if (!parsed.success) throw new HttpError(400, "bad_request", "q must be 3 to 100 characters.");
      return Response.json({ results: await searchChatThreads(client, userId, parsed.data) });
    }
    const rows: { id: string; title: string | null; kind: string; last_message_at: string | null;
      unread_at: string | null }[] = [];
    for (let start = 0; ; start += 500) {
      const { data, error } = await client.from("coach_threads")
        .select("id, title, kind, last_message_at, unread_at").eq("user_id", userId)
        .is("deleted_at", null).order("last_message_at", { ascending: false, nullsFirst: false })
        .order("id", { ascending: false }).range(start, start + 499);
      if (error) throw new HttpError(500, "internal", "Could not read your threads.");
      rows.push(...(data ?? []));
      if (!data || data.length < 500) break;
    }
    return Response.json(rows.map((t) => ({
      id: t.id, title: t.title, kind: t.kind, lastMessageAt: t.last_message_at,
      unread: t.unread_at !== null && t.unread_at !== undefined,
    })));
  });
}

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    const { userId, client } = await authorized(req);
    const body = await readJson(req, createSchema, 4 * 1024);
    const { data, error } = await client.from("coach_threads")
      .insert({ user_id: userId, title: body.title ?? null, kind: "chat" })
      .select("id, title, kind, last_message_at").single();
    if (error?.message.includes("coach_chat_limit")) {
      throw new HttpError(409, "chat_limit", "You have eight chats. Continue an existing chat.");
    }
    if (error || !data) throw new HttpError(500, "internal", "Could not start a thread.");
    return Response.json(data);
  });
}
