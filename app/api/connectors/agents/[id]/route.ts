import { requireUser } from "@/lib/server/auth";
import { deleteConnector, patchConnector, patchSchema } from "@/lib/server/agent-connectors";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { parseUuid } from "@/lib/server/validate";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, context: Context) {
  try {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`connectors:agents:write:${userId}`, 30, 60);
    const id = parseUuid((await context.params).id);
    const patch = await readJson(req, patchSchema, 4096);
    return Response.json({ connector: await patchConnector(userId, id, patch) },
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return jsonError(error); }
}

export async function DELETE(req: Request, context: Context) {
  try {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`connectors:agents:write:${userId}`, 30, 60);
    await deleteConnector(userId, parseUuid((await context.params).id));
    return new Response(null, { status: 204 });
  } catch (error) { return jsonError(error); }
}
