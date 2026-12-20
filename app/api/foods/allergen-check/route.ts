/** POST /api/foods/allergen-check — marks or clears inspected products as label-checked for avoided allergens. */
import { z } from "zod";
import { markLabelChecked } from "@/lib/server/allergen-evidence";
import { HttpError, requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({
  foodRefIds: z.array(z.string().uuid()).min(1).max(4),
  checked: z.boolean(),
  allergenKeys: z.array(z.string().min(1).max(40)).min(1).max(40),
  // Kept optional so omission returns 422 `revision_required` rather than 400.
  expectedRevisions: z.record(z.string().uuid(), z.number().int().positive()).optional(),
}).strict();

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    await enforceRateLimit(`foods:allergen-check:pre:ip:${requestIp(req)}`, 240, 60);
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`foods:allergen-check:${userId}`, 60, 60);
    const body = await readJson(req, Body, 4096);
    if (!body.expectedRevisions || body.foodRefIds.some((id) => !(id in body.expectedRevisions!))) {
      throw new HttpError(422, "revision_required", "This request must carry the revision you inspected.");
    }
    return Response.json(await markLabelChecked(
      client, userId, body.foodRefIds, body.allergenKeys, body.checked, body.expectedRevisions,
    ));
  });
}
