import type { SupabaseClient } from "@supabase/supabase-js";
import { tokenCoachReads } from "@/lib/ag-ui/coach-client";
import { runAgentInputSchema, userText } from "@/lib/ag-ui/input";
import { withJevBudget } from "@/lib/ai/request-budget";
import { COACH_RESPONSE_DEADLINE_MS } from "@/lib/coach/turn";
import { uuidV5 } from "@/lib/foods/uuid5";
import { readCappedText, rejectDeclaredOversize } from "@/lib/mcp/body";
import type { ToolContext } from "@/lib/mcp/expenditure-tools";
import { todaySummary } from "@/lib/mcp/meals-tools";
import { adminClient } from "@/lib/server/admin";
import { streamAgent } from "@/lib/server/ag-ui-stream";
import { HttpError, requireUser } from "@/lib/server/auth";
import { runTurn } from "@/lib/server/coach-turn";
import type { StageDeps } from "@/lib/server/coach-turn/types";
import { withTokenUser } from "@/lib/server/privileged";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { assertCoachEnabled, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** A token reads sleep, workouts and body data only with `health:read`, so its lookups are the stricter of the MCP server's two rules (`read` alone gives the daily figures there). */
const refused = async () => { throw new HttpError(403, "forbidden", "This connection may not read sleep, body or training data."); };
const noHealth: StageDeps["ports"] = { bodyDays: refused, training: refused };

async function answer(req: Request, startedAt: number, ctx: ToolContext, client: SupabaseClient, ports?: StageDeps["ports"]) {
  const raw = await readCappedText(req);
  let parsedJson: unknown;
  try { parsedJson = JSON.parse(raw); } catch { throw new HttpError(400, "invalid_json"); }
  const parsed = runAgentInputSchema.safeParse(parsedJson);
  if (!parsed.success) throw new HttpError(400, "invalid_run");
  const { threadId, runId, parentRunId } = parsed.data;
  const text = userText(parsed.data);
  if (!text) throw new HttpError(400, "invalid_message", "End with a user message of 1 to 2000 characters.");
  const thread = await uuidV5(ctx.userId, `ag-ui:thread:${threadId}`);
  const messageId = await uuidV5(thread, `run:${runId}`);
  const [snapshot, existing] = await Promise.all([
    todaySummary(ctx, new Date(startedAt)),
    ctx.admin.from("coach_threads").select("id,deleted_at").eq("user_id", ctx.userId).eq("id", thread).maybeSingle(),
  ]);
  if (existing.error) throw new HttpError(503, "history_unavailable");
  if (existing.data?.deleted_at) throw new HttpError(404, "not_found");
  const deadlineAt = startedAt + COACH_RESPONSE_DEADLINE_MS;
  if (Date.now() >= deadlineAt) throw new HttpError(503, "timeout");
  let first = !existing.data;
  return streamAgent({
    threadId, runId, parentRunId, snapshot, signal: req.signal, deadlineAt,
    run: (signal) => runTurn(client, ctx.admin, ctx.userId, {
      threadId: existing.data ? thread : null, messageId, text,
      now: new Date(startedAt).toISOString(), tz: snapshot.zone ?? "UTC",
    }, {
      startedAt, signal, ports,
      newId: () => { if (!first) return crypto.randomUUID(); first = false; return thread; },
    }),
  });
}

export async function POST(req: Request): Promise<Response> {
  const startedAt = Date.now();
  return withJevBudget(() => runRoute(async () => {
    assertCoachEnabled();
    await enforceRateLimit(`coach:pre:ip:${requestIp(req)}`, 120, 60);
    rejectDeclaredOversize(req);
    if (req.headers.has("authorization")) {
      return await withTokenUser(req, "read", async ({ userId, tokenId, scopes }, admin) => {
        await enforceRateLimit(`mcp:${tokenId}`, 60, 60);
        const ctx = { admin, userId };
        return answer(req, startedAt, ctx, tokenCoachReads(ctx), scopes.includes("health:read") ? undefined : noHealth);
      });
    }
    const { userId, client } = await requireUser(req);
    return await answer(req, startedAt, { userId, admin: adminClient() }, client);
  }, { wwwAuthenticate: "Bearer" }));
}
