import { connectorSchema, createConnector, listConnectors } from "@/lib/server/agent-connectors";
import { requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { privateNoStoreJson, runRoute } from "@/app/api/_api-route-a";

export async function GET(req: Request) {
  return runRoute(async () => {
    const { userId } = await requireUser(req);
    return privateNoStoreJson({ connectors: await listConnectors(userId) });
  });
}

export async function POST(req: Request) {
  return runRoute(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`agent-create:${userId}`, 10, 60);
    return privateNoStoreJson({ connector: await createConnector(userId, await readJson(req, connectorSchema, 4096)) }, 201);
  });
}
