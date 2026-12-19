import { removeTasteDislike } from "@/lib/server/taste-dislike-remove";
import { tasteDislikeRemoveRequestSchema, type TasteDislikeRemoveRequest } from "@/lib/profile/taste-dislike-remove";
import { enforceRateLimit, jsonRoute, NO_STORE, readJson, requestIp, requireUser } from "../../../_route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request): Promise<Response> => jsonRoute(async () => {
  await enforceRateLimit(`taste-dislike-remove:pre:ip:${requestIp(req)}`, 120, 60);
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`taste-dislike-remove:${userId}`, 30, 60);
  const body = await readJson(req, tasteDislikeRemoveRequestSchema, 1024) as TasteDislikeRemoveRequest;
  return removeTasteDislike(client, userId, body.actionId, body.key);
}, NO_STORE);
