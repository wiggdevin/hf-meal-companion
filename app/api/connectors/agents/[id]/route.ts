import { deleteConnector, patchConnector, patchSchema } from "@/lib/server/agent-connectors";
import { requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { parseUuid } from "@/lib/server/validate";
import { noContent, privateNoStoreJson, runRoute } from "@/app/api/_api-route-a";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, context: Context) {
  return runRoute(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`connectors:agents:write:${userId}`, 30, 60);
    const id = parseUuid((await context.params).id);
    return privateNoStoreJson({ connector: await patchConnector(userId, id, await readJson(req, patchSchema, 4096)) });
  });
}

export async function DELETE(req: Request, context: Context) {
  return runRoute(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`connectors:agents:write:${userId}`, 30, 60);
    await deleteConnector(userId, parseUuid((await context.params).id));
    return noContent();
  });
}
