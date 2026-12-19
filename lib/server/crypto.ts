/** AES-256-GCM sealing for OAuth tokens: [12-byte IV | ciphertext | 16-byte tag] as base64. */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { OauthTokens } from "@/lib/health/contract";

const IV_BYTES = 12;
const TAG_BYTES = 16;

export function healthTokenKey(): Buffer {
  const raw = process.env.HEALTH_TOKEN_KEY;
  if (!raw) throw new Error("HEALTH_TOKEN_KEY not set");
  return Buffer.from(raw, "base64");
}

function assertKey(key: Buffer): Buffer {
  if (key.length !== 32) throw new Error("HEALTH_TOKEN_KEY must decode to 32 bytes");
  return key;
}

export function sealOauth(plain: OauthTokens, key: Buffer = healthTokenKey()): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", assertKey(key), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(plain), "utf8"), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64");
}

export function openOauth(sealed: string, key: Buffer = healthTokenKey()): OauthTokens {
  const bytes = Buffer.from(sealed, "base64");
  if (bytes.length <= IV_BYTES + TAG_BYTES) throw new Error("sealed value is too short");
  const decipher = createDecipheriv("aes-256-gcm", assertKey(key), bytes.subarray(0, IV_BYTES));
  decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES));
  const plain = Buffer.concat([decipher.update(bytes.subarray(IV_BYTES, bytes.length - TAG_BYTES)), decipher.final()]).toString("utf8");
  return JSON.parse(plain) as OauthTokens;
}
