/** GET|POST /api/training/coach — coach links and voice notes. Adults only; seeing who you are linked to, ending and deleting always work. */
import { isoDateIn } from "@/lib/server/account-day";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { acceptInvite, coachFeed, createInvite, deleteNote, endLink, listenTo, lookAtInvite, markHeard, postNote,
  signNote } from "@/lib/server/coach-notes-store";
import { resolveVerifiedAdultBirthDate } from "@/lib/server/social-auth";
import { socialError, socialJson } from "@/lib/server/social-http";
import { coachActionSchema } from "@/lib/training/coach-notes";
import { enforceRateLimit, readJson, requireUser, route } from "@/app/api/shopping/_route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const onError = { onError: (error: unknown) => socialError(error) };
const ALWAYS = new Set(["end", "delete"]);
// UTC-12, like the community, so no phone clock opens this a day early.
const assertAdult = (client: SupabaseClient, userId: string) => resolveVerifiedAdultBirthDate(client, userId, isoDateIn("Etc/GMT+12"));
const isAdult = (client: SupabaseClient, userId: string) => assertAdult(client, userId).then(() => true,
  (e: unknown) => { if (e instanceof HttpError && e.code === "adult_required") return false; throw e; });

export async function GET(req: Request): Promise<Response> {
  return route(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:coach:read:${userId}`, 120, 60);
    return socialJson(await coachFeed(adminClient(), userId, () => isAdult(client, userId)));
  }, onError);
}

export async function POST(req: Request): Promise<Response> {
  return route(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`training:coach:write:${userId}`, 60, 60);
    const input = await readJson(req, coachActionSchema, 16_384);
    if (!ALWAYS.has(input.action)) await assertAdult(client, userId);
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
