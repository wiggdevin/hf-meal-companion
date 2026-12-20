import { randomBytes, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OauthTokens } from "@/lib/health/contract";
import { openOauth, sealOauth } from "@/lib/server/crypto";
import { hashToken, toBytea } from "@/lib/server/tokens";

export const HEALTH_TOKEN_PREFIX = "smh_";
export type ResealResult = { sealed: string; changed: boolean };

export function issueSourceToken(): { raw: string; hash: Buffer } {
  const raw = `${HEALTH_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { raw, hash: hashToken(raw) };
}
export async function resolveSourceByToken(
  admin: SupabaseClient, raw: string,
): Promise<{ id: string; userId: string; kind: string } | null> {
  if (typeof raw !== "string" || !raw.startsWith(HEALTH_TOKEN_PREFIX)) return null;
  const hash = hashToken(raw);
  const { data, error } = await admin.from("health_sources")
    .select("id, user_id, kind, token_hash").eq("token_hash", toBytea(hash)).is("revoked_at", null).maybeSingle();
  if (error || !data) return null;
  const rawHash = (data as { token_hash: unknown }).token_hash;
  const stored = typeof rawHash === "string" && rawHash.startsWith("\\x") ? Buffer.from(rawHash.slice(2), "hex") : null;
  if (!stored || stored.length !== hash.length || !timingSafeEqual(stored, hash)) return null;
  const row = data as { id: string; user_id: string; kind: string };
  return { id: row.id, userId: row.user_id, kind: row.kind };
}
export const previousHealthTokenKey = (env: NodeJS.ProcessEnv = process.env): Buffer | null =>
  env.HEALTH_TOKEN_KEY_PREVIOUS ? Buffer.from(env.HEALTH_TOKEN_KEY_PREVIOUS, "base64") : null;
export function openOauthAnyKey(sealed: string): OauthTokens {
  try { return openOauth(sealed); }
  catch (error) {
    const previous = previousHealthTokenKey();
    if (!previous) throw error;
    try { return openOauth(sealed, previous); } catch { throw error; }
  }
}
export function resealOauth(sealed: string, oldKey: Buffer, newKey: Buffer): ResealResult {
  try { openOauth(sealed, newKey); return { sealed, changed: false }; } catch { /* re-seal below */ }
  const tokens = openOauth(sealed, oldKey);
  const next = sealOauth(tokens, newKey);
  if (JSON.stringify(openOauth(next, newKey)) !== JSON.stringify(tokens)) throw new Error("re-seal round trip differs");
  return { sealed: next, changed: true };
}
