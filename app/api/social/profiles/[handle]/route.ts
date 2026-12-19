import { loadProfileByHandle } from "@/lib/server/social-store";
import { enforceRateLimit, HttpError, readySocial, requireUser, socialRun } from "../../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ handle: string }> };

export const GET = (req: Request, ctx: Context): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:profile_handle:${auth.userId}`, 60, 60);
  const social = await readySocial(req, auth);
  const loaded = await loadProfileByHandle(social.admin, social.publicProfileId, (await ctx.params).handle);
  if (!loaded) throw new HttpError(404, "profile_not_found", "Profile not found.");
  return loaded;
});
