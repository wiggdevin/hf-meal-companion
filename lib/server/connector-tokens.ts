import { z } from "zod";
import { TOKEN_SCOPES } from "@/lib/mcp/scopes";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { mintToken, toBytea } from "@/lib/server/tokens";

const fields = "id,label,scopes,created_at,last_used_at,revoked_at,expires_at";
export const mintSchema = z.strictObject({
  label: z.string().trim().min(1).max(80),
  scopes: z.array(z.enum(TOKEN_SCOPES)).min(1).max(TOKEN_SCOPES.length)
    .refine(scopes => new Set(scopes).size === scopes.length),
});

export async function listTokens(userId: string) {
  const { data, error } = await adminClient().from("api_tokens").select(fields)
    .eq("user_id", userId).order("created_at", { ascending: false });
  if (error) throw new HttpError(503, "tokens_unavailable", "Could not load tokens.");
  return data ?? [];
}

export async function issueToken(userId: string, input: z.infer<typeof mintSchema>) {
  const { raw, hash } = mintToken();
  // The database serializes the active-token cap with inserts. No count-then-insert race.
  const { data, error } = await adminClient().from("api_tokens")
    .insert({ ...input, user_id: userId, token_hash: toBytea(hash) }).select(fields).single();
  if (error?.message === "active_token_limit") {
    throw new HttpError(409, "token_limit", "Revoke an active token first. You can have up to 10.");
  }
  if (error || !data) throw new HttpError(503, "tokens_unavailable", "Could not create a token.");
  return { token: data, raw };
}
