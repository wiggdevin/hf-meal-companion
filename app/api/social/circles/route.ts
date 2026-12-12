import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertSocialProfileReady, requireAdultSocialUser } from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import { listCircles, toggleCircleMembership } from "@/lib/server/social-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 4 * 1024;

const circleToggleSchema = z.object({
  circleId: z.string().trim().min(1).max(64),
  join: z.boolean(),
});

export async function GET(req: Request): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:circles:read:${auth.userId}`, 60, 60);

    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const circles = await listCircles(social.admin, social.publicProfileId);
    return socialJson({ circles });
  } catch (err) {
    return socialError(err);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:circles:write:${auth.userId}`, 30, 60);

    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const input = await readJson(req, circleToggleSchema, MAX_BYTES);
    const circle = await toggleCircleMembership(
      social.admin,
      social.publicProfileId,
      input.circleId,
      input.join,
    );
    return socialJson({ circle });
  } catch (err) {
    return socialError(err);
  }
}
