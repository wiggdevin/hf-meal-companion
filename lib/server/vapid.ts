/** The key that says to the push services of the browsers that a message comes from this server (RFC 8292). */
import { createECDH } from "node:crypto";

export type VapidKeys = { privateKey: Buffer; publicKey: string };
type Env = Record<string, string | undefined>;
/** `VAPID_PRIVATE_KEY` is 32 random bytes in base64. The public key follows from it, so the two can never be from different pairs. */
export function vapidKeys(env: Env = process.env): VapidKeys | null {
  const privateKey = Buffer.from(env.VAPID_PRIVATE_KEY?.trim() ?? "", "base64");
  if (privateKey.length !== 32) return null;
  try {
    const pair = createECDH("prime256v1"); pair.setPrivateKey(privateKey);
    return { privateKey, publicKey: pair.getPublicKey("base64url") };
  } catch { return null; }
}
/** The key is there, so a message can be sent. */
export const remindersOn = (env?: Env): boolean => vapidKeys(env) !== null;
