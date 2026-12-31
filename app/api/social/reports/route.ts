import { z } from "zod";
import { listMyModerationReports, submitModerationReport } from "@/lib/server/social-moderation-07b";
import { enforceRateLimit, readJson, readySocial, requireUser, socialJson, socialRun } from "../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const reportPostSchema = z.object({
  targetKind: z.enum(["post", "comment", "message", "club", "profile", "event", "challenge"]), targetId: z.string().uuid(),
  reason: z.enum(["harassment", "unsafe_diet_advice", "spam", "minor_safety", "impersonation", "other"]),
  detail: z.string().trim().max(500).optional(),
});

export const GET = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:reports:read:${auth.userId}`, 60, 60);
  const social = await readySocial(req, auth);
  return { reports: await listMyModerationReports(social.admin, social.publicProfileId) };
});

export const POST = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:reports:write:${auth.userId}`, 15, 60);
  const social = await readySocial(req, auth);
  const input = await readJson(req, reportPostSchema, 4096);
  const { report, duplicate } = await submitModerationReport(social.admin, social.publicProfileId, input, social.userId);
  return socialJson({ report, duplicate }, { status: duplicate ? 200 : 201 });
});
