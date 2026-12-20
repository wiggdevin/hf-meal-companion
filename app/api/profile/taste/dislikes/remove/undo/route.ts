import { undoRemoveTasteDislike } from "@/lib/server/taste-dislike-remove";
import { tasteDislikeRemoveUndoRequestSchema } from "@/lib/profile/taste-dislike-remove";
import { enforceRateLimit, jsonRoute, NO_STORE, readJson, requestIp, requireUser } from "../../../../_route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request): Promise<Response> => jsonRoute(async () => {
  await enforceRateLimit(`taste-dislike-undo:pre:ip:${requestIp(req)}`, 120, 60);
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`taste-dislike-undo:${userId}`, 30, 60);
  const { actionId } = await readJson(req, tasteDislikeRemoveUndoRequestSchema, 1024);
  return undoRemoveTasteDislike(client, userId, actionId);
}, NO_STORE);
