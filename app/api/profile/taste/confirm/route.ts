import { tasteChipsEnabled } from "@/lib/server/taste-chips";
import { confirmTasteChips } from "@/lib/server/taste-confirm";
import { tasteConfirmRequestSchema, type TasteConfirmRequest } from "@/lib/profile/taste-confirm";
import { enforceRateLimit, HttpError, jsonRoute, NO_STORE, readJson, requestIp, requireUser } from "../../_route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = (req: Request): Promise<Response> => jsonRoute(async () => {
  await enforceRateLimit(`taste-confirm:pre:ip:${requestIp(req)}`, 120, 60);
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`taste-confirm:${userId}`, 30, 60);
  if (!tasteChipsEnabled()) throw new HttpError(404, "not_enabled", "Taste chips are not available yet.");
  const body = await readJson(req, tasteConfirmRequestSchema, 8192) as TasteConfirmRequest;
  return confirmTasteChips(client, userId, body);
}, NO_STORE);
