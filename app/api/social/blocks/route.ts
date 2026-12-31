import { listBlockedPeople, unblockPerson } from "@/lib/server/social-lists";
import { enforceRateLimit, parseUuid, readySocial, requireUser, socialRun } from "../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:blocks:read:${auth.userId}`, 60, 60);
  const social = await readySocial(req, auth);
  return { people: await listBlockedPeople(social.admin, social.publicProfileId) };
});

export const DELETE = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:interact:${auth.userId}`, 60, 60);
  const profileId = parseUuid(new URL(req.url).searchParams.get("profileId") ?? "", "profile id");
  const social = await readySocial(req, auth);
  await unblockPerson(social.admin, social.publicProfileId, profileId);
  return { ok: true };
});
