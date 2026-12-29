import "server-only";
/** The cart on its way to Kroger's sign-in and back. It travels sealed in the person's own cookie, so no database holds it. */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { CART_MAX } from "@/lib/shopping/kroger/cart-result";
import { cartItemSchema, type CartItem } from "@/lib/shopping/kroger/contract";

export const CART_COOKIE = "kroger_cart";
export const CART_TTL_S = 600;
const PATH = "/api/shopping/kroger", IV = 12, TAG = 16;
const Saved = z.object({ user: z.string().min(1), state: z.string().min(20), until: z.number(), items: z.array(z.tuple([z.string(), z.number()])).min(1).max(CART_MAX) });
/** Made from the client secret, so there is no second key to set or lose. */
const keyOf = (secret: string) => Buffer.from(hkdfSync("sha256", secret, "", "kroger-cart-cookie-v1", 32));

export function sealCart(user: string, items: readonly CartItem[], secret: string, now = Date.now()): { state: string; value: string } {
  const state = randomBytes(24).toString("base64url"), iv = randomBytes(IV), cipher = createCipheriv("aes-256-gcm", keyOf(secret), iv);
  const plain = JSON.stringify({ user, state, until: now + CART_TTL_S * 1000, items: items.map((i) => [i.upc, i.quantity]) });
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return { state, value: Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url") };
}
/** The items and whose they are, only when this browser started this very sign-in and not too long ago. */
export function openCart(value: string | null, state: string | null, secret: string, now = Date.now()): { user: string; until: number; items: CartItem[] } | null {
  if (!value || !state) return null;
  try {
    const bytes = Buffer.from(value, "base64url");
    if (bytes.length <= IV + TAG) return null;
    const decipher = createDecipheriv("aes-256-gcm", keyOf(secret), bytes.subarray(0, IV));
    decipher.setAuthTag(bytes.subarray(bytes.length - TAG));
    const plain = Buffer.concat([decipher.update(bytes.subarray(IV, bytes.length - TAG)), decipher.final()]).toString("utf8");
    const saved = Saved.parse(JSON.parse(plain)), a = Buffer.from(saved.state), b = Buffer.from(state);
    if (a.length !== b.length || !timingSafeEqual(a, b) || saved.until <= now) return null;
    return { user: saved.user, until: saved.until, items: saved.items.map(([upc, quantity]) => cartItemSchema.parse({ upc, quantity })) };
  } catch { return null; }
}
/** Seconds that a used sign-in is remembered (lib/server/ratelimit.ts). Its windows begin at fixed times, so this is one that has no such time within the sign-in. */
export function rememberFor(until: number): number {
  const at = (ms: number, window: number) => Math.floor(ms / 1000 / window);
  return [86_400, 82_739, 79_078, 75_417].find((window) => at(until, window) === at(until - CART_TTL_S * 1000, window)) ?? 86_400;
}
/** `Lax`: Kroger sends the person back with a plain link, and that must carry the cookie. */
const cookie = (value: string, age: string, secure: boolean) =>
  `${CART_COOKIE}=${value}; Path=${PATH}; ${age}HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
/** No age: Kroger's rules want a cart gone when the browser closes. The ten minutes are sealed inside, as `until`. */
export const cartCookie = (value: string, secure: boolean) => cookie(value, "", secure);
export const clearCartCookie = (secure: boolean) => cookie("", "Max-Age=0; ", secure);
export const readCartCookie = (req: Request) =>
  (req.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${CART_COOKIE}=`))?.slice(CART_COOKIE.length + 1) || null;
