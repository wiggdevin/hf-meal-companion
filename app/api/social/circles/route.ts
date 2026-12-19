import { z } from "zod";
import { listCircles, toggleCircleMembership } from "@/lib/server/social-store";
import { enforceRateLimit, readJson, readySocial, requireUser, socialRun } from "../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const circleToggleSchema = z.object({ circleId: z.string().trim().min(1).max(64), join: z.boolean() });

export const GET = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:circles:read:${auth.userId}`, 60, 60);
  const social = await readySocial(req, auth);
  return { circles: await listCircles(social.admin, social.publicProfileId) };
});

export const POST = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:circles:write:${auth.userId}`, 30, 60);
  const social = await readySocial(req, auth);
  const input = await readJson(req, circleToggleSchema, 4096);
  return { circle: await toggleCircleMembership(social.admin, social.publicProfileId, input.circleId, input.join) };
});
