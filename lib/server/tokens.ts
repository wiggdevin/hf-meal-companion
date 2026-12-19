// Opaque personal access tokens; only the SHA-256 hash is stored.
import { createHash, randomBytes } from "node:crypto";

export const TOKEN_PREFIX = "smc_";
export const hashToken = (raw: string): Buffer => createHash("sha256").update(raw, "utf8").digest();
export const hasScope = (scopes: string[], required: string): boolean => Array.isArray(scopes) && scopes.includes(required);
export const toBytea = (hash: Buffer): string => `\\x${hash.toString("hex")}`; // PostgREST bytea hex literal.

export function mintToken(): { raw: string; hash: Buffer } {
  const raw = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { raw, hash: hashToken(raw) };
}
