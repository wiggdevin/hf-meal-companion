/** The calendar address of the signed-in person: is it on (GET), make a new one (POST, the only answer that holds it), may it name things (PATCH), end it (DELETE). */
import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { requireUser } from "@/lib/server/auth";
import { endFeed, newFeedAddress, readFeedStatus, setFeedNames } from "@/lib/server/calendar-feed";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { privateNoStoreJson, runPrivateNoStore } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const Names = z.object({ names: z.boolean() }).strict();

export function GET(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`calendar:feed:read:${userId}`, 60, 60);
    return privateNoStoreJson(await readFeedStatus(adminClient(), userId));
  });
}
export function POST(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`calendar:feed:new:${userId}`, 20, 3600);
    return privateNoStoreJson(await newFeedAddress(adminClient(), userId));
  });
}
export function PATCH(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`calendar:feed:names:${userId}`, 60, 3600);
    return privateNoStoreJson(await setFeedNames(adminClient(), userId, (await readJson(req, Names, 256)).names));
  });
}
export function DELETE(req: Request): Promise<Response> {
  return runPrivateNoStore(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`calendar:feed:end:${userId}`, 60, 3600);
    return privateNoStoreJson(await endFeed(adminClient(), userId));
  });
}
