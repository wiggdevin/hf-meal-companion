import { tasteChipsEnabled } from "@/lib/server/taste-chips";
import { undoTasteChips } from "@/lib/server/taste-confirm";
import { tasteUndoRequestSchema } from "@/lib/profile/taste-confirm";
import { enforceRateLimit, HttpError, jsonRoute, NO_STORE, readJson, requestIp, requireUser } from "../../_route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request): Promise<Response> => jsonRoute(async () => {
  await enforceRateLimit(`taste-undo:pre:ip:${requestIp(req)}`, 120, 60);
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`taste-undo:${userId}`, 30, 60);
  if (!tasteChipsEnabled()) throw new HttpError(404, "not_enabled", "Taste chips are not available yet.");
  const { actionId } = await readJson(req, tasteUndoRequestSchema, 1024);
  return undoTasteChips(client, userId, actionId);
}, NO_STORE);
