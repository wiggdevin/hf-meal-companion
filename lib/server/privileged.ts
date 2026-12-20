// Privileged boundary for opaque MCP bearer tokens: resolves exactly one user_id and checks scopes.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TokenScope } from "@/lib/mcp/scopes";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { hashToken, hasScope, toBytea } from "@/lib/server/tokens";

export type TokenUser = { userId: string; tokenId: string; scopes: string[] };
export type { TokenScope } from "@/lib/mcp/scopes";
export type ScopeResolver = (ctx: TokenUser) => Promise<Iterable<TokenScope>>;

type TokenRow = { id: string; user_id: string | null; scopes: string[] | null };

function bearer(req: Request): string | null {
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

export async function withTokenUser<T>(
  req: Request, scope: TokenScope | ScopeResolver, fn: (ctx: TokenUser, admin: SupabaseClient) => Promise<T>,
): Promise<T> {
  const raw = bearer(req);
  if (!raw) throw new HttpError(401, "unauthorized", "Bearer token required.");
  const admin = adminClient();
  const { data, error } = await admin.rpc("lookup_api_token", { p_token_hash: toBytea(hashToken(raw)) });
  if (error) throw new HttpError(401, "unauthorized", "Token lookup failed.");
  const row = (Array.isArray(data) ? data[0] : data) as TokenRow | undefined;
  if (!row || typeof row.user_id !== "string" || row.user_id.length === 0) {
    throw new HttpError(401, "unauthorized", "Unknown, revoked or expired token.");
  }
  const scopes = Array.isArray(row.scopes) ? row.scopes : [];
  const ctx: TokenUser = { userId: row.user_id, tokenId: row.id, scopes };
  const required = typeof scope === "function" ? [...await scope(ctx)] : [scope];
  for (const each of required.length > 0 ? required : ["read" as const]) {
    if (!hasScope(scopes, each)) throw new HttpError(403, "forbidden", `Token lacks the "${each}" scope.`);
  }
  return fn(ctx, admin);
}
