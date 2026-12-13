import { requireUser } from "@/lib/server/auth";
import { issueToken, listTokens, mintSchema } from "@/lib/server/connector-tokens";
import { jsonError, readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(req: Request) {
  try {
    const { userId } = await requireUser(req);
    return Response.json({ tokens: await listTokens(userId) }, { headers });
  } catch (error) { return jsonError(error); }
}

export async function POST(req: Request) {
  try {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`mint-token:${userId}`, 10, 60);
    const body = await readJson(req, mintSchema, 2048);
    return Response.json(await issueToken(userId, body), { status: 201, headers });
  } catch (error) { return jsonError(error); }
}
