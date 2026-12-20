import { z } from "zod";
import { MEDIA_PATH } from "@/lib/capture/types";
import { adminClient } from "@/lib/server/admin";
import { draftPantryPhoto } from "@/lib/server/pantry-photo";
import { readJson, enforceRateLimit, requireRecipeUser, noStoreRoute } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
export const maxDuration = 15;
const Body = z.object({ mediaPath: z.string().max(200).regex(MEDIA_PATH) });
export async function POST(req: Request): Promise<Response> {
  return noStoreRoute(async () => {
    const { userId } = await requireRecipeUser(req);
    await enforceRateLimit(`pantry:photo:user:${userId}`, 10, 60);
    const body = await readJson(req, Body, 2048);
    return draftPantryPhoto(adminClient(), userId, body.mediaPath);
  });
}
