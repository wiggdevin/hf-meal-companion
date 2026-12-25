/** GET|POST /api/chefs — the listed chefs (`?take=` for a longer page); one chef's contact; a report about a chef (docs/specs/chef-partners.md). */
import { chefAskSchema, chefTake } from "@/lib/chefs/schema";
import { adminClient } from "@/lib/server/admin";
import { assertChefsOpen, chefContact, listChefs, reportChef } from "@/lib/server/chef-partners";
import { privateNoStoreJson, runPrivateNoStore } from "@/app/api/_api-route-a";
import { enforceRateLimit, readJson, requireUser } from "@/app/api/shopping/_route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`chefs:read:${userId}`, 60, 60);
    assertChefsOpen();
    return privateNoStoreJson(await listChefs(adminClient(), userId, chefTake(req)));
  });
}

export async function POST(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`chefs:ask:${userId}`, 30, 60);
    assertChefsOpen();
    const input = await readJson(req, chefAskSchema, 8192);
    // A day's worth for a person who looks around, and far too few to copy the list.
    await enforceRateLimit(`chefs:${input.action}:${userId}`, input.action === "contact" ? 20 : 10, 86_400);
    if (input.action === "contact") return privateNoStoreJson({ contact: await chefContact(adminClient(), userId, input.id) });
    const held = await reportChef(adminClient(), userId, input.id, input.kind, input.detail);
    // For the log alert. No name and no words of the person who reported.
    console.warn("[chef-report]", JSON.stringify({ chef: input.id, kind: input.kind, held }));
    return privateNoStoreJson({ ok: true }, 201);
  });
}
