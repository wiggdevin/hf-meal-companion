import { z } from "zod";
import { PREP_STATES } from "@/lib/search/query";
import { HttpError, requireUser } from "@/lib/server/auth";
import { clientIp, searchFoods } from "@/lib/server/catalog";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
export const maxDuration = 15;

const MAX_URL_BYTES = 8 * 1024;
const WINDOW_SECONDS = 60;
const Query = z.object({
  q: z.string().trim().min(1).max(120),
  brand: z.string().trim().min(1).max(120).optional(),
  prep: z.enum(PREP_STATES).optional(),
  limit: z.coerce.number().int().min(1).max(25).default(25),
});

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    await enforceRateLimit(`foods:search:ip:${clientIp(req)}`, 600, WINDOW_SECONDS);
    if (Buffer.byteLength(req.url, "utf8") > MAX_URL_BYTES) {
      throw new HttpError(413, "too_large", `Request over ${MAX_URL_BYTES} bytes.`);
    }
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`foods:search:${userId}`, 120, WINDOW_SECONDS);
    const parsed = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!parsed.success) throw new HttpError(400, "bad_request", "Check q, brand, prep and limit.");
    return Response.json(await searchFoods(client, parsed.data, userId));
  }, { retryAfter: WINDOW_SECONDS });
}
