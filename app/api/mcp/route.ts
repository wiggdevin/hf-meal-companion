import { createMcpHandler } from "mcp-handler";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseMessages, readCappedText, rejectDeclaredOversize, scopesForMessages } from "@/lib/mcp/body";
import { registerTools, TOOL_SCOPES } from "@/lib/mcp/registry";
import { jsonError } from "@/lib/server/http";
import { withTokenUser, type TokenUser } from "@/lib/server/privileged";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { hashToken } from "@/lib/server/tokens";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const PRE_IDENTITY_LIMIT = 30;
const buildMcpHandler = (ctx: TokenUser, admin: SupabaseClient) => createMcpHandler(
  (server) => registerTools(server, { userId: ctx.userId, admin }),
  { serverInfo: { name: "meal-companion", version: "2.0.0" }, instructions: "Use the registered user-scoped tools only." },
);
function preIdentityKey(req: Request): string {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  return token
    ? `mcp:pre:${hashToken(token).toString("hex")}`
    : `mcp:pre:none:ip:${req.headers.get("x-real-ip") ?? "unknown"}`;
}
async function guarded(req: Request): Promise<Response> {
  try {
    // IP check runs first so refused callers stop in memory before a token-hash DB hit.
    await enforceRateLimit(`mcp:pre:ip:${req.headers.get("x-real-ip") ?? "unknown"}`, PRE_IDENTITY_LIMIT, 60);
    await enforceRateLimit(preIdentityKey(req), PRE_IDENTITY_LIMIT, 60);
    rejectDeclaredOversize(req);
    const bodyConsumed = req.method !== "GET" && req.method !== "DELETE";
    let raw = "";
    const requiredScopes = async (ctx: TokenUser) => {
      await enforceRateLimit(`mcp:${ctx.tokenId}`, 60, 60);
      if (!bodyConsumed) return ["read" as const];
      raw = await readCappedText(req);
      return scopesForMessages(parseMessages(raw), TOOL_SCOPES);
    };
    return await withTokenUser(req, requiredScopes, async (ctx, admin) => {
      const replayed = bodyConsumed
        ? new Request(req.url, { method: req.method, headers: req.headers, body: raw })
        : req;
      return buildMcpHandler(ctx, admin)(replayed);
    });
  } catch (error) {
    const response = jsonError(error);
    if (response.status === 401) response.headers.set("WWW-Authenticate", "Bearer");
    return response;
  }
}
export { guarded as GET, guarded as POST, guarded as DELETE };
