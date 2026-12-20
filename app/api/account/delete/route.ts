/** POST /api/account/delete — gated self-serve account deletion requiring recent sign-in and `{ confirm: "DELETE" }`. */
import { z } from "zod";
import { deleteAccount, requireRecentSignIn } from "@/lib/server/account-delete";
import { accountDeletionEnabled } from "@/lib/server/account-deletion-flag";
import { adminClient } from "@/lib/server/admin";
import { HttpError, requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { noStoreJson, runNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const bodySchema = z.object({ confirm: z.literal("DELETE") }).strict();

export async function POST(req: Request): Promise<Response> {
  return runNoStore(async () => {
    if (!accountDeletionEnabled()) throw new HttpError(404, "not_enabled", "Account deletion is not available.");
    await enforceRateLimit(`account-delete:pre:ip:${requestIp(req)}`, 30, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`account-delete:${userId}`, 5, 600);
    await readJson(req, bodySchema, 256);
    await requireRecentSignIn(client);
    return noStoreJson(await deleteAccount(adminClient(), userId));
  });
}
