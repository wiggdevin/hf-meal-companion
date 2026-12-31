/** GET|POST /api/social/review — for the accounts in SOCIAL_REVIEWER_USER_IDS; for anyone else it does not exist. */
import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { assertSocialReviewer, decideReport, listReports } from "@/lib/server/social-review";
import { enforceRateLimit, readJson, requireUser, socialRun } from "../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const decisionSchema = z.object({
  targetKind: z.enum(["post", "comment", "message", "club", "profile"]), targetId: z.string().uuid(),
  action: z.enum(["keep", "remove", "suspend", "restore", "readmit"]),
}).strict();

export const GET = (req: Request): Promise<Response> => socialRun(async () => {
  const { userId } = await requireUser(req);
  assertSocialReviewer(userId);
  await enforceRateLimit(`social:review:${userId}`, 120, 60);
  return listReports(adminClient(), userId, new URL(req.url).searchParams.get("show") === "closed");
});

export const POST = (req: Request): Promise<Response> => socialRun(async () => {
  const { userId } = await requireUser(req);
  assertSocialReviewer(userId);
  await enforceRateLimit(`social:review:write:${userId}`, 60, 60);
  await decideReport(adminClient(), userId, await readJson(req, decisionSchema, 1024));
  return { ok: true };
});
