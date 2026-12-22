/** GET|POST /api/training/coach — coach links and voice notes. Adults only to invite, accept or post; ending and deleting always work. */
import { isoDateIn } from "@/lib/server/account-day";
import { adminClient } from "@/lib/server/admin";
import { acceptInvite, coachFeed, createInvite, deleteNote, endLink, listenTo, lookAtInvite, markHeard, postNote,
  signNote } from "@/lib/server/coach-notes-store";
import { resolveVerifiedAdultBirthDate } from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import { coachActionSchema } from "@/lib/training/coach-notes";
import { enforceRateLimit, readJson, requireUser, route } from "@/app/api/shopping/_route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const onError = { onError: (error: unknown) => socialError(error) };
const ADULTS_ONLY = new Set(["invite", "accept", "sign", "post"]);

export async function GET(req: Request): Promise<Response> {
  return route(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`training:coach:read:${userId}`, 120, 60);
    return socialJson(await coachFeed(adminClient(), userId));
  }, onError);
}

export async function POST(req: Request): Promise<Response> {
  return route(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:coach:write:${userId}`, 60, 60);
    const input = await readJson(req, coachActionSchema, 16_384);
    // UTC-12, like the community, so no phone clock opens this a day early.
    if (ADULTS_ONLY.has(input.action)) await resolveVerifiedAdultBirthDate(client, userId, isoDateIn("Etc/GMT+12"));
    const admin = adminClient();
    switch (input.action) {
      case "invite": return socialJson(await createInvite(admin, userId, input));
      case "look": return socialJson(await lookAtInvite(admin, userId, input.token));
      case "accept": return socialJson(await acceptInvite(admin, userId, input.token));
      case "end": await endLink(admin, userId, input.id); break;
      case "sign": return socialJson(await signNote(admin, userId, input.id));
      case "post": await postNote(admin, userId, input); break;
      case "delete": await deleteNote(admin, userId, input.id); break;
      case "audio": return socialJson(await listenTo(admin, userId, input.id));
      case "heard": await markHeard(admin, userId, input.id); break;
    }
    return socialJson({ ok: true });
  }, onError);
}
