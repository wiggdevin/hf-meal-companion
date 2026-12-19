import { issueToken, listTokens, mintSchema } from "@/lib/server/connector-tokens";
import { requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { privateNoStoreJson, runRoute } from "@/app/api/_api-route-a";

export async function GET(req: Request) {
  return runRoute(async () => {
    const { userId } = await requireUser(req);
    return privateNoStoreJson({ tokens: await listTokens(userId) });
  });
}

export async function POST(req: Request) {
  return runRoute(async () => {
    const { userId } = await requireUser(req);
    await enforceRateLimit(`mint-token:${userId}`, 10, 60);
    return privateNoStoreJson(await issueToken(userId, await readJson(req, mintSchema, 2048)), 201);
  });
}
