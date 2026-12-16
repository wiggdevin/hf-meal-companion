import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertSocialProfileReady, requireAdultSocialUser } from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import { listMyModerationReports, submitModerationReport } from "@/lib/server/social-moderation-07b";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 4 * 1024;

const reportPostSchema = z.object({
  targetKind: z.enum(["post", "comment", "message", "club", "profile"]),
  targetId: z.string().uuid(),
  reason: z.enum([
    "harassment",
    "unsafe_diet_advice",
    "spam",
    "minor_safety",
    "impersonation",
    "other",
  ]),
  detail: z.string().trim().max(500).optional(),
});

export async function GET(req: Request): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:reports:read:${auth.userId}`, 60, 60);

    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const reports = await listMyModerationReports(social.admin, social.publicProfileId);
    return socialJson({ reports });
  } catch (err) {
    return socialError(err);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:reports:write:${auth.userId}`, 15, 60);

    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const input = await readJson(req, reportPostSchema, MAX_BYTES);
    const { report, duplicate } = await submitModerationReport(
      social.admin,
      social.publicProfileId,
      input,
      social.userId,
    );
    return socialJson({ report, duplicate }, { status: duplicate ? 200 : 201 });
  } catch (err) {
    return socialError(err);
  }
}
