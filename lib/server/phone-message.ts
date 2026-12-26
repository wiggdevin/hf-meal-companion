/** One message to one browser: locked for that browser alone (RFC 8291 and 8188) and signed by this server (RFC 8292). */
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";
import { isServiceAddress } from "@/lib/server/notification-devices";
import type { VapidKeys } from "@/lib/server/vapid";

export type Device = { endpoint: string; p256dh: string; auth: string };
/** sent: the service took it. gone: this browser takes no more messages. failed: the service or the way to it. */
export type Delivery = "sent" | "gone" | "failed";
/** All messages have this size, so the size tells the service nothing about the words. */
export const MESSAGE_BYTES = 1_024;
const RECORD_BYTES = 4_096, SIGNED_FOR_S = 12 * 3_600, TIMEOUT_MS = 5_000, AGAIN_MS = 1_500;
const hkdf = (secret: Buffer, salt: Buffer, info: Buffer | string, size: number) => Buffer.from(hkdfSync("sha256", secret, salt, info, size));

/** `fixed` is for the example of the RFC only: a salt and a key are never used twice. */
export function lock(text: string, { p256dh, auth }: Pick<Device, "p256dh" | "auth">, size = MESSAGE_BYTES, fixed?: { salt: Buffer; privateKey: Buffer }): Buffer {
  const theirs = Buffer.from(p256dh, "base64url"), once = createECDH("prime256v1");
  if (fixed) once.setPrivateKey(fixed.privateKey); else once.generateKeys();
  const ours = once.getPublicKey(), salt = fixed?.salt ?? randomBytes(16);
  const secret = hkdf(once.computeSecret(theirs), Buffer.from(auth, "base64url"), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, ours]), 32);
  const cipher = createCipheriv("aes-128-gcm", hkdf(secret, salt, "Content-Encoding: aes128gcm\0", 16), hkdf(secret, salt, "Content-Encoding: nonce\0", 12));
  const words = Buffer.from(text), end = Buffer.from([2]), head = Buffer.alloc(5); head.writeUInt32BE(RECORD_BYTES); head[4] = ours.length;
  const locked = [cipher.update(Buffer.concat([words, end, Buffer.alloc(Math.max(0, size - words.length - 1))])), cipher.final(), cipher.getAuthTag()];
  return Buffer.concat([salt, head, ours, ...locked]);
}

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
/** "This message is from the server with this key", for one service and for half a day. */
export function signedFor(endpoint: string, { privateKey, publicKey }: VapidKeys, site: string, now = Date.now()): string {
  const point = Buffer.from(publicKey, "base64url"), said = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1_000) + SIGNED_FOR_S, sub: site })}`;
  const key = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: privateKey.toString("base64url"), x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } });
  return `vapid t=${said}.${sign("sha256", Buffer.from(said), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}, k=${publicKey}`;
}

/** `keepS`: how long the service holds it for a phone that is off. A busy service is asked a second time. Without an answer nobody knows if it was taken, so then it is not sent again. */
export async function deliver(device: Device, text: string, keys: VapidKeys, opts: { site: string; keepS: number; fetch?: typeof fetch; wait?: (ms: number) => Promise<void> }): Promise<Delivery> {
  const { site, keepS, fetch: send = fetch, wait = (ms) => new Promise((done) => setTimeout(done, ms)) } = opts;
  if (!isServiceAddress(device.endpoint)) return "gone";
  try {
    for (let turn = 0; ; turn += 1) {
      const res = await send(device.endpoint, {
        method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS), body: new Uint8Array(lock(text, device)),
        headers: { authorization: signedFor(device.endpoint, keys, site), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: String(keepS), urgency: "high" },
      });
      await res.body?.cancel().catch(() => undefined);
      if (res.ok) return "sent";
      if (res.status === 404 || res.status === 410) return "gone";
      if (turn > 0 || (res.status !== 429 && res.status < 500)) { console.warn("a reminder was refused", { service: new URL(device.endpoint).host, status: res.status }); return "failed"; }
      await wait(AGAIN_MS);
    }
  } catch (error) {
    console.warn("a reminder got no answer", { service: new URL(device.endpoint).host, error: error instanceof Error ? error.name : "unknown" });
    return "failed";
  }
}
