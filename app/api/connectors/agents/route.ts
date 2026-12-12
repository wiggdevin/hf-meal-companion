import { requireUser } from "@/lib/server/auth";
import { connectorSchema, createConnector, listConnectors } from "@/lib/server/agent-connectors";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(req: Request) {
  try {
    const { userId } = await requireUser(req);
    return Response.json({ connectors: await listConnectors(userId) }, { headers });
  } catch (error) { return jsonError(error); }
}

export async function POST(req: Request) {
  try {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`agent-create:${userId}`, 10, 60);
    const body = await readJson(req, connectorSchema, 4096);
    return Response.json({ connector: await createConnector(userId, body) }, { status: 201, headers });
  } catch (error) { return jsonError(error); }
}
