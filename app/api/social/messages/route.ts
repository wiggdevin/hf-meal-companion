import { z } from "zod";
import { listConversationMessages, listConversations, sendDirectMessage } from "@/lib/server/social-store";
import {
  assertFreeTextEnabled, enforceRateLimit, parseOptionalIsoBefore, parseUuid, readJson, readySocial, requireUser, socialRun,
} from "../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const messagePostSchema = z.object({
  conversationId: z.string().uuid().optional(),
  recipientProfileId: z.string().uuid().optional(),
  recipientHandle: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,24}$/).optional(),
  body: z.string().trim().min(1).max(1000),
  sharedPostId: z.string().uuid().nullable().optional(),
}).refine(
  (v) => Boolean(v.conversationId || v.recipientProfileId || v.recipientHandle),
  "Specify conversationId, recipientProfileId, or recipientHandle.",
);

export const GET = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  assertFreeTextEnabled();
  await enforceRateLimit(`social:messages:read:${auth.userId}`, 60, 60);
  const social = await readySocial(req, auth);
  const sp = new URL(req.url).searchParams;
  const rawConversationId = sp.get("conversationId")?.trim();
  if (!rawConversationId) return { conversations: await listConversations(social.admin, social.publicProfileId) };
  const conversationId = parseUuid(rawConversationId, "conversationId");
  const before = parseOptionalIsoBefore(sp.get("before"));
  return { conversationId, messages: await listConversationMessages(social.admin, social.publicProfileId, conversationId, { before }) };
});

export const POST = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  assertFreeTextEnabled();
  await enforceRateLimit(`social:messages:write:${auth.userId}`, 30, 60);
  const social = await readySocial(req, auth);
  const input = await readJson(req, messagePostSchema, 8192);
  return { message: await sendDirectMessage(social.admin, social, input) };
}, 201);
