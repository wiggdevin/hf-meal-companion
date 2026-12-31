import { z } from "zod";
import { partClubTies } from "@/lib/server/social-clubs";
import { actOnPerson } from "@/lib/server/social-lists";
import { loadProfileByHandle } from "@/lib/server/social-store";
import { enforceRateLimit, HttpError, readJson, readySocial, requireUser, socialRun } from "../../_social-route";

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

const actionSchema = z.object({ action: z.enum(["follow", "unfollow", "block"]) });

/** For a person whose posts are not at hand. The interact route does the same from a post. */
export const POST = (req: Request, ctx: Context): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:interact:${auth.userId}`, 60, 60);
  const social = await readySocial(req, auth);
  const { action } = await readJson(req, actionSchema, 1024);
  const done = await actOnPerson(social.admin, social.publicProfileId, (await ctx.params).handle, action);
  return action === "block" ? { ...done, ...await partClubTies(social.admin, social.publicProfileId, done.profileId) } : done;
});
