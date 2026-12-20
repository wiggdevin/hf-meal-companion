import { z } from "zod";
import { getDmPreferences, updateDmPreferences } from "@/lib/server/social-moderation-07b";
import { enforceRateLimit, readJson, readySocial, requireUser, socialRun } from "../_social-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const dmPreferencesPutSchema = z.object({
  allowDmsFrom: z.enum(["none", "mutuals", "members"]),
  dailyCap: z.number().int().min(1).max(100),
  cooldownSeconds: z.number().int().min(5).max(3600),
});

export const GET = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:dm-prefs:read:${auth.userId}`, 60, 60);
  const social = await readySocial(req, auth);
  return { preferences: await getDmPreferences(social.admin, social.publicProfileId) };
});

export const PUT = (req: Request): Promise<Response> => socialRun(async () => {
  const auth = await requireUser(req);
  await enforceRateLimit(`social:dm-prefs:write:${auth.userId}`, 20, 60);
  const social = await readySocial(req, auth);
  const input = await readJson(req, dmPreferencesPutSchema, 4096);
  return { preferences: await updateDmPreferences(social.admin, social.publicProfileId, input) };
});
