import { HttpError, requireUser } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { assertSocialProfileReady, requireAdultSocialUser } from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import { loadProfileByHandle } from "@/lib/server/social-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ handle: string }> };

export async function GET(req: Request, ctx: Context): Promise<Response> {
  try {
    const auth = await requireUser(req);
    await enforceRateLimit(`social:profile_handle:${auth.userId}`, 60, 60);

    const social = await requireAdultSocialUser(req, auth);
    assertSocialProfileReady(social);

    const rawHandle = (await ctx.params).handle;
    const loaded = await loadProfileByHandle(social.admin, social.publicProfileId, rawHandle);
    if (!loaded) {
      throw new HttpError(404, "profile_not_found", "Profile not found.");
    }

    return socialJson(loaded);
  } catch (err) {
    return socialError(err);
  }
}
