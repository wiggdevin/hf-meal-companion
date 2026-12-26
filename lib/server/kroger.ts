import "server-only";
/** Kroger's public API: the store at a spot, what is on its shelf, and "add to cart" for a person who signs in there. */
import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { metresBetween, type Spot } from "@/lib/shopping/distance";
import type { CartItem } from "@/lib/shopping/kroger/contract";
import type { KrogerProduct } from "@/lib/shopping/kroger/pick";

export const KROGER_API = "https://api.kroger.com/v1";
/** The map's pin and Kroger's own are not at the same door. */
export const SAME_STORE_M = 600;
const CALL_MS = 6_000, RESULTS = 30, DAY_S = 86_400;
/** Kroger counts calls per app and day. We stop a little before it does, for everyone. */
const PRODUCT_CALLS_A_DAY = 9_500, STORE_CALLS_A_DAY = 1_500, CART_CALLS_A_DAY = 4_500;

export type KrogerConfig = { id: string; secret: string; redirect: string };
/** Null until all three values are set: the page then works as it does without Kroger. */
export function krogerConfig(env: Record<string, string | undefined> = process.env): KrogerConfig | null {
  const [id, secret, redirect] = [env.KROGER_CLIENT_ID, env.KROGER_CLIENT_SECRET, env.KROGER_REDIRECT_URI].map((v) => v?.trim() ?? "");
  return id && secret && URL.canParse(redirect) ? { id, secret, redirect } : null;
}
export function requireKroger(): KrogerConfig {
  const config = krogerConfig();
  if (!config) throw new HttpError(404, "kroger_off", "Kroger is not connected to this app.");
  return config;
}
export class KrogerUnavailable extends HttpError {
  constructor() { super(503, "kroger_unavailable", "Kroger isn't answering right now. Your list is safe."); }
}
export type KrogerDeps = { fetch?: typeof fetch; now?: () => number };
/** Logs say what failed and never what was asked: no food, no place and no token. */
function fail(what: string): never { console.warn(`[kroger] ${what}`); throw new KrogerUnavailable(); }

async function call(what: string, path: string, init: RequestInit, deps: KrogerDeps): Promise<Response> {
  let res: Response;
  try { res = await (deps.fetch ?? fetch)(`${KROGER_API}${path}`, { ...init, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(CALL_MS) }); }
  catch { return fail(`${what}: no answer`); }
  if (res.ok) return res;
  await res.body?.cancel().catch(() => undefined);
  // A token that Kroger refuses is not used again.
  if (res.status === 401) forgetAppToken();
  return fail(`${what}: status ${res.status}`);
}
const json = async (what: string, res: Response): Promise<unknown> => { try { return await res.json(); } catch { return fail(`${what}: malformed answer`); } };

const Token = z.object({ access_token: z.string().min(1), expires_in: z.number().positive().optional() });
async function token(config: KrogerConfig, body: Record<string, string>, deps: KrogerDeps) {
  const res = await call("sign-in", "/connect/oauth2/token", {
    method: "POST", body: new URLSearchParams(body).toString(),
    headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${Buffer.from(`${config.id}:${config.secret}`).toString("base64")}` },
  }, deps);
  const parsed = Token.safeParse(await json("sign-in", res));
  return parsed.success ? parsed.data : fail("sign-in: malformed answer");
}
/** The app's own token, for stores and products. It names no person, so one is shared until it is about to end. */
let shared: { id: string; value: string; until: number } | null = null;
export const forgetAppToken = () => { shared = null; };
export async function appToken(config: KrogerConfig, deps: KrogerDeps = {}): Promise<string> {
  const now = (deps.now ?? Date.now)();
  if (shared && shared.id === config.id && shared.until > now) return shared.value;
  const { access_token, expires_in = 1800 } = await token(config, { grant_type: "client_credentials", scope: "product.compact" }, deps);
  shared = { id: config.id, value: access_token, until: now + Math.max(0, expires_in - 60) * 1000 };
  return access_token;
}
const read = async (what: string, path: string, query: Record<string, string>, bearer: string, deps: KrogerDeps) =>
  json(what, await call(what, `${path}?${new URLSearchParams(query)}`, { headers: { accept: "application/json", authorization: `Bearer ${bearer}` } }, deps));

const Store = z.object({ locationId: z.string().min(1), geolocation: z.object({ latitude: z.number(), longitude: z.number() }).passthrough() }).passthrough();
const Rows = z.object({ data: z.array(z.unknown()) }).passthrough();
/** Kroger's own id for the store at this spot, or null when it has none there. Only the store's place is sent, never the person's. */
export async function storeAt(spot: Spot, bearer: string, deps: KrogerDeps = {}): Promise<string | null> {
  await enforceRateLimit("kroger:stores", STORE_CALLS_A_DAY, DAY_S);
  const answer = Rows.safeParse(await read("stores", "/locations",
    { "filter.latLong.near": `${spot.lat},${spot.lon}`, "filter.radiusInMiles": "1", "filter.limit": "10" }, bearer, deps));
  if (!answer.success) return fail("stores: malformed answer");
  const [near] = answer.data.data.flatMap((row) => Store.safeParse(row).data ?? [])
    .map((s) => ({ id: s.locationId, metres: metresBetween(spot, { lat: s.geolocation.latitude, lon: s.geolocation.longitude }) }))
    .filter((s) => s.metres <= SAME_STORE_M).sort((a, b) => a.metres - b.metres);
  return near?.id ?? null;
}

const Price = z.object({ regular: z.number(), promo: z.number().nullish() }).passthrough();
const Product = z.object({
  upc: z.string().regex(/^\d{8,14}$/), description: z.string().min(1), brand: z.string().nullish(), categories: z.array(z.string()).nullish(),
  items: z.array(z.object({ size: z.string().nullish(), price: Price.nullish(),
    inventory: z.object({ stockLevel: z.string().nullish() }).passthrough().nullish() }).passthrough()).min(1),
}).passthrough();
/** One product as the picker reads it, or null: without a price at this store it is not for sale there. */
export function toProduct(row: unknown): KrogerProduct | null {
  const parsed = Product.safeParse(row), item = parsed.data?.items[0], price = item?.price;
  if (!parsed.success || !item || !price || !(price.regular > 0)) return null;
  const { upc, description, brand, categories } = parsed.data, promo = price.promo ?? 0;
  return { upc, name: description, brand: brand ?? null, size: item.size ?? null, categories: categories ?? [],
    regular: price.regular, sale: promo > 0 && promo < price.regular ? promo : null, inStock: !/out_of_stock/i.test(item.inventory?.stockLevel ?? "") };
}
/** Kept nowhere: Kroger lets an app show its products, not store them. */
export async function searchProducts(term: string, locationId: string, bearer: string, deps: KrogerDeps = {}): Promise<KrogerProduct[]> {
  if (term.length < 3) return [];
  await enforceRateLimit("kroger:products", PRODUCT_CALLS_A_DAY, DAY_S);
  const answer = Rows.safeParse(await read("products", "/products",
    { "filter.term": term, "filter.locationId": locationId, "filter.limit": String(RESULTS) }, bearer, deps));
  return answer.success ? answer.data.data.flatMap((row) => toProduct(row) ?? []) : fail("products: malformed answer");
}

export const authorizeUrl = (config: KrogerConfig, state: string) => `${KROGER_API}/connect/oauth2/authorize?${new URLSearchParams({
  client_id: config.id, redirect_uri: config.redirect, response_type: "code", scope: "cart.basic:write", state })}`;
/** Uses the person's sign-in once, for this cart, and keeps nothing of it. The app never sees a payment. */
export async function addToCart(config: KrogerConfig, code: string, items: readonly CartItem[], deps: KrogerDeps = {}): Promise<void> {
  await enforceRateLimit("kroger:cart", CART_CALLS_A_DAY, DAY_S);
  const { access_token } = await token(config, { grant_type: "authorization_code", code, redirect_uri: config.redirect }, deps);
  const res = await call("cart", "/cart/add", { method: "PUT", body: JSON.stringify({ items }),
    headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${access_token}` } }, deps);
  await res.body?.cancel().catch(() => undefined);
}
