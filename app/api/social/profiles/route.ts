import { findPeople } from "@/lib/server/social-lists";
import { enforceRateLimit, readySocial, requireUser, socialRun } from "../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Members by handle or name. With no `q`, the people that the viewer follows. */
export const GET = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:people:${auth.userId}`, 60, 60);
  const social = await readySocial(req, auth);
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 60);
  return { people: await findPeople(social.admin, social.publicProfileId, q) };
});
