import { HttpError, requireUser } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { parseUuid } from "@/lib/server/validate";
import { noContent, runRoute } from "@/app/api/_api-route-a";

export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  return runRoute(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`connectors:tokens:write:${userId}`, 30, 60);
    const id = parseUuid((await context.params).id);
    const { data, error } = await client.rpc("revoke_api_token", { p_user_id: userId, p_token_id: id });
    if (error) throw new HttpError(503, "tokens_unavailable", "Could not revoke this token.");
    if (data !== true) throw new HttpError(404, "not_found", "No active token found.");
    return noContent();
  });
}
