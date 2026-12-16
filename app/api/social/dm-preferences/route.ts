import { z } from "zod";
import { requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertSocialProfileReady, requireAdultSocialUser } from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import { getDmPreferences, updateDmPreferences } from "@/lib/server/social-moderation-07b";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 4 * 1024;

const dmPreferencesPutSchema = z.object({
  allowDmsFrom: z.enum(["none", "mutuals", "members"]),
  dailyCap: z.number().int().min(1).max(100),
  cooldownSeconds: z.number().int().min(5).max(3600),
});

export async function GET(req: Request): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:dm-prefs:read:${auth.userId}`, 60, 60);

    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const preferences = await getDmPreferences(social.admin, social.publicProfileId);
    return socialJson({ preferences });
  } catch (err) {
    return socialError(err);
  }
}

export async function PUT(req: Request): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:dm-prefs:write:${auth.userId}`, 20, 60);

    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const input = await readJson(req, dmPreferencesPutSchema, MAX_BYTES);
    const preferences = await updateDmPreferences(social.admin, social.publicProfileId, input);
    return socialJson({ preferences });
  } catch (err) {
    return socialError(err);
  }
}
