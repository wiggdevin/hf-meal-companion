/**
 * /api/ops/v1/cases/:ref/reply
 *   POST  answers the case with an approved template, for the revision that was approved. The same request may be
 *         repeated: it never sends a second email. The recipient is looked up here and is never taken in or given out.
 *   GET   ?operationKey= says what became of that reply, with the key for reading. Sends nothing.
 */
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { resendSender } from "@/lib/server/delivery/resend";
import { readJson } from "@/lib/server/http";
import { requireOpsKey } from "@/lib/server/ops-auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { OPERATION_KEY, findReply, replyRequestSchema, replyToCase, type ReplySummary } from "@/lib/server/support/reply";
import { caseIdOf } from "@/lib/server/support/restricted";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BYTES = 2048;
type Context = { params: Promise<{ ref: string }> };

async function caseIn(ctx: Context): Promise<string> {
  const id = caseIdOf((await ctx.params).ref);
  if (id === null) throw new HttpError(400, "bad_request", "The case reference is not valid.");
  return id;
}
const answer = (reply: ReplySummary | null): Response => noStoreJson({ version: 1, reply, observedAt: new Date().toISOString() });

export async function POST(req: Request, ctx: Context): Promise<Response> {
  return runNoStore(async () => {
    await requireOpsKey(req, "cases.reply");
    await enforceRateLimit(`ops-case-reply:ip:${requestIp(req)}`, 30, 60);
    const caseId = await caseIn(ctx);
    const request = await readJson(req, replyRequestSchema, MAX_BYTES);
    return answer(await replyToCase(adminClient(), resendSender(), caseId, request));
  });
}

export async function GET(req: Request, ctx: Context): Promise<Response> {
  return runNoStore(async () => {
    await requireOpsKey(req, "cases.read");
    await enforceRateLimit(`ops-case-reply-read:ip:${requestIp(req)}`, 60, 60);
    const caseId = await caseIn(ctx);
    const operationKey = new URL(req.url).searchParams.get("operationKey") ?? "";
    if (!OPERATION_KEY.test(operationKey)) throw new HttpError(400, "bad_request", "The operation key is not valid.");
    return answer(await findReply(adminClient(), caseId, operationKey));
  });
}
