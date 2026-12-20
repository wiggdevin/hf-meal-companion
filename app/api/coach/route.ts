/** POST /api/coach — executes one coach turn (plain JSON or streaming SSE). */
import { withJevBudget } from "@/lib/ai/request-budget";
import { ASSISTANT_NAME } from "@/lib/brand";
import { acceptsCoachStream } from "@/lib/coach/stream-events";
import { COACH_RESPONSE_DEADLINE_MS } from "@/lib/coach/turn";
import { coachTurnRequestSchema } from "@/lib/coach/types";
import { adminClient } from "@/lib/server/admin";
import { requireUser } from "@/lib/server/auth";
import { CoachRateLimited } from "@/lib/server/coach";
import { streamTurn } from "@/lib/server/coach-stream";
import { runTurn } from "@/lib/server/coach-turn";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { assertCoachEnabled } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
export const maxDuration = 60;

const TIMED_OUT_BODY = { error: "timeout", message: `${ASSISTANT_NAME} did not answer in time. Try again.` };

async function beforeResponseDeadline(work: Promise<Response>, arrivedAt: number): Promise<Response> {
  void work.catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Response>((resolve) => {
    timer = setTimeout(
      () => resolve(Response.json(TIMED_OUT_BODY, { status: 503 })),
      Math.max(0, arrivedAt + COACH_RESPONSE_DEADLINE_MS - Date.now()),
    );
  });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}

function errorResponse(e: unknown): Response {
  if (e instanceof CoachRateLimited) {
    return new Response(
      JSON.stringify({ error: e.code, message: e.message, retryAfterSeconds: e.retryAfterSeconds }),
      { status: 429, headers: { "content-type": "application/json", "retry-after": String(e.retryAfterSeconds) } },
    );
  }
  return jsonError(e);
}

export async function POST(req: Request): Promise<Response> {
  const arrivedAt = Date.now();
  return withJevBudget(() => beforeResponseDeadline(handle(req, arrivedAt), arrivedAt));
}

async function handle(req: Request, arrivedAt: number): Promise<Response> {
  try {
    assertCoachEnabled();
    await enforceRateLimit(`coach:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId, client } = await requireUser(req);
    const body = await readJson(req, coachTurnRequestSchema, 16 * 1024);
    const answer = async (draft?: (text: string) => void) => {
      const turn = await runTurn(client, adminClient(), userId, body, {
        startedAt: arrivedAt, signal: req.signal, ...(draft ? { draft } : {}),
      });
      return body.scope ? { ...turn, scope: body.scope } : turn;
    };
    if (acceptsCoachStream(req.headers.get("accept"))) {
      return streamTurn({
        run: answer,
        toError: async (e) => {
          const res = errorResponse(e);
          return { status: res.status, body: await res.json() };
        },
        deadlineAt: arrivedAt + COACH_RESPONSE_DEADLINE_MS,
        timedOut: () => ({ status: 503, body: TIMED_OUT_BODY }),
      });
    }
    return Response.json(await answer());
  } catch (e) {
    return errorResponse(e);
  }
}
