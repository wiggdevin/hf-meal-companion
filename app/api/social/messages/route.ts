import { z } from "zod";
import { HttpError, requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertSocialProfileReady, requireAdultSocialUser } from "@/lib/server/social-auth";
import { parseOptionalIsoBefore, socialError, socialJson } from "@/lib/server/social-http";
import {
  listConversationMessages,
  listConversations,
  sendDirectMessage,
} from "@/lib/server/social-store";
import { parseUuid } from "@/lib/server/validate";
import { socialFreeTextEnabled } from "@/lib/social/launch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 8 * 1024;

const messagePostSchema = z
  .object({
    conversationId: z.string().uuid().optional(),
    recipientProfileId: z.string().uuid().optional(),
    recipientHandle: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9_]{3,24}$/)
      .optional(),
    body: z.string().trim().min(1).max(1000),
    sharedPostId: z.string().uuid().nullable().optional(),
  })
  .refine(
    (v) => Boolean(v.conversationId || v.recipientProfileId || v.recipientHandle),
    "Specify conversationId, recipientProfileId, or recipientHandle.",
  );

export async function GET(req: Request): Promise<Response> {
  try {
    const auth = await requireUser(req);
    if (!socialFreeTextEnabled()) {
      throw new HttpError(
        403,
        "launch_restricted",
        "Free-text comments and direct messages are not enabled at launch.",
      );
    }
    await enforceRateLimit(`social:messages:read:${auth.userId}`, 60, 60);

    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const url = new URL(req.url);
    const rawConversationId = url.searchParams.get("conversationId")?.trim();
    if (rawConversationId) {
      const conversationId = parseUuid(rawConversationId, "conversationId");
      const before = parseOptionalIsoBefore(url.searchParams.get("before"));
      const messages = await listConversationMessages(
        social.admin,
        social.publicProfileId,
        conversationId,
        { before },
      );
      return socialJson({ conversationId, messages });
    }

    const conversations = await listConversations(social.admin, social.publicProfileId);
    return socialJson({ conversations });
  } catch (err) {
    return socialError(err);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const auth = await requireUser(req);
    if (!socialFreeTextEnabled()) {
      throw new HttpError(
        403,
        "launch_restricted",
        "Free-text comments and direct messages are not enabled at launch.",
      );
    }
    await enforceRateLimit(`social:messages:write:${auth.userId}`, 30, 60);

    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const input = await readJson(req, messagePostSchema, MAX_BYTES);
    const message = await sendDirectMessage(social.admin, social, input);
    return socialJson({ message }, { status: 201 });
  } catch (err) {
    return socialError(err);
  }
}
