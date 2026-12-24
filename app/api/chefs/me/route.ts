/** GET|POST /api/chefs/me — a chef's own application and listing: save a draft, send it, take no new customers. */
import { chefMeSchema } from "@/lib/chefs/schema";
import { adminClient } from "@/lib/server/admin";
import { assertChefsOpen, myChef, saveChef, setChefAway } from "@/lib/server/chef-partners";
import { privateNoStoreJson, runPrivateNoStore } from "@/app/api/_api-route-a";
import { enforceRateLimit, readJson, requireUser } from "@/app/api/shopping/_route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`chefs:me:${userId}`, 60, 60);
    assertChefsOpen();
    return privateNoStoreJson(await myChef(adminClient(), userId));
  });
}

export async function POST(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`chefs:me:write:${userId}`, 60, 600);
    assertChefsOpen();
    const input = await readJson(req, chefMeSchema, 16_384);
    if (input.action === "away") await setChefAway(adminClient(), userId, input.away);
    else await saveChef(adminClient(), userId, input);
    return privateNoStoreJson(await myChef(adminClient(), userId));
  });
}
