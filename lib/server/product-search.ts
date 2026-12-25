import "server-only";
/** Finds products in Shopify shops, with the price of now. It buys nothing: the person opens the page of the shop and pays there.
 *  Shop MCP (https://shop.dev/docs/search): fixed origin, no key. Its rules: prices are not kept, links and pictures are used as they come. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { APP_NAME } from "@/lib/brand";
import { HttpError } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { SHOP_IMAGES } from "@/lib/security-headers";
import { markShoppingItems } from "@/lib/server/shopping-rule-marks";
import type { ProductAnswer, ProductHit, ProductQuery } from "@/lib/shopping/products";

export const SHOP_ORIGIN = "https://mcp.shop.com/";
export const SHOP_BUDGET_MS = 8_000;
const MCP_VERSION = "2026-07-28", TOOL = "search_catalog", ASKED = 20, SHOWN = 6;
const unavailable = (why: string) => {
  console.warn(`[product-search] ${why}`);
  return new HttpError(503, "products_unavailable", "Shops cannot be searched right now. Try again in a moment.");
};

/** Not looked for, whoever asks: medicines, drugs for weight loss or muscle, alcohol, tobacco. "Tablets" and "capsules" are supplements too. */
const NOT_LOOKED_FOR = /\b(?:prescription|antibiotics?|opioids?|laxatives?|diuretics?|water pills?|diet pills?|weight[\s-]?loss (?:pills?|drugs?|injections?)|fat burners?|appetite suppress\w*|semaglutide|ozempic|wegovy|mounjaro|tirzepatide|metformin|insulin|warfarin|ephedr\w*|clenbuterol|dnp|dinitrophenol|sarms?|steroids?|testosterone|melanotan|peptides? injections?|beer|wine|vodka|whiske?y|gin|rum|tequila|liquor|cigarettes?|tobacco|vapes?|nicotine)\b/i;
/** "Rum raisin", "ginger beer" and "wine vinegar" are food. */
const STILL_FOOD = /\b(?:vinegar|extract|raisins?|glass(?:es)?|(?:root|ginger) beer|alcohol[\s-]?free|non[\s-]?alcoholic)\b/i;
const refused = (words: string) => NOT_LOOKED_FOR.test(words) && !STILL_FOOD.test(words);

const Price = z.object({ amount: z.number().int().positive(), currency: z.string().regex(/^[A-Z]{3}$/) });
const Media = z.array(z.object({ type: z.string().optional(), url: z.string() })).optional().catch(undefined);
const Variant = z.object({
  id: z.string().min(1).max(200), price: Price, url: z.string(), media: Media, placement: z.unknown().optional(),
  availability: z.object({ available: z.boolean().optional() }).optional(), seller: z.object({ name: z.string().optional() }).optional(),
});
const Product = z.object({ title: z.string(), media: Media, variants: z.array(z.unknown()) });
const Answer = z.object({ result: z.object({ isError: z.boolean().optional(), structuredContent: z.object({
  products: z.array(z.unknown()), messages: z.array(z.object({ type: z.string(), content: z.string() }).catch({ type: "", content: "" })).optional().catch(undefined),
}) }) });

const plain = (text: string, max: number) => text.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, max).trim();
/** Only a page that a browser opens over https, exactly as the shop search gave it. */
function httpsUrl(raw: string): URL | null {
  try { const url = new URL(raw); return url.protocol === "https:" && !url.username && !url.password && url.hostname.includes(".") ? url : null; } catch { return null; }
}
function hitOf(raw: unknown): ProductHit | null {
  const product = Product.safeParse(raw); if (!product.success) return null;
  const { data } = product;
  for (const one of data.variants) {
    const variant = Variant.safeParse(one); if (!variant.success) continue;
    const { id, price, url, availability, placement, seller, media } = variant.data, page = httpsUrl(url), title = plain(data.title, 140);
    // A placement is an advertisement. This search asks for none, so none is shown as if it were a result.
    if (!page || !title || refused(title) || availability?.available === false || placement) continue;
    const image = [...media ?? [], ...data.media ?? []].find((m) => (m.type ?? "image") === "image" && httpsUrl(m.url)?.origin === SHOP_IMAGES);
    const host = page.hostname.replace(/^www\./, "");
    return { id, title, shop: plain(seller?.name ?? "", 60) || host, host, url, price, image: image?.url ?? null };
  }
  return null;
}

/** How many of the smallest unit one whole unit of money has: 100 for dollars, 1 for yen. */
const minorUnits = (currency: string) => 10 ** (new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2);
const mostOf = ({ max }: ProductQuery) => max ? Math.round(max.amount * minorUnits(max.currency)) : Infinity;

export function searchBody(asked: ProductQuery, country: string | null) {
  const { query, max } = asked;
  return { jsonrpc: "2.0", id: 1, method: "tools/call", params: {
    name: TOOL,
    _meta: { "io.modelcontextprotocol/protocolVersion": MCP_VERSION, "io.modelcontextprotocol/clientInfo": { name: APP_NAME, version: "1.0" }, "io.modelcontextprotocol/clientCapabilities": {} },
    arguments: { catalog: {
      query, pagination: { limit: ASKED },
      ...(country || max ? { context: { ...(country ? { address_country: country } : {}), ...(max ? { currency: max.currency } : {}) } } : {}),
      filters: { available: true, ...(country ? { ships_to: { country } } : {}), ...(max ? { price: { max: mostOf(asked) } } : {}) },
    } },
  } };
}

async function askShops(query: ProductQuery, country: string | null, fetcher: typeof fetch): Promise<{ hits: ProductHit[]; warnings: string[] }> {
  const signal = AbortSignal.timeout(SHOP_BUDGET_MS);
  let body: unknown;
  try {
    const res = await fetcher(SHOP_ORIGIN, { method: "POST", signal, redirect: "error", cache: "no-store", body: JSON.stringify(searchBody(query, country)),
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": MCP_VERSION, "mcp-method": "tools/call", "mcp-name": TOOL } });
    if (!res.ok) { await res.body?.cancel().catch(() => undefined); throw unavailable(`status ${res.status}`); }
    body = await res.json();
  } catch (error) { throw error instanceof HttpError ? error : unavailable(signal.aborted ? "timeout" : "no answer that can be read"); }
  const answer = Answer.safeParse(body);
  if (!answer.success || answer.data.result.isError) throw unavailable("an answer in another shape");
  const { products, messages = [] } = answer.data.result.structuredContent;
  const hits = products.flatMap((p) => hitOf(p) ?? []);
  if (products.length && !hits.length) console.warn("[product-search] no product of the answer can be shown");
  return { hits, warnings: messages.filter((m) => m.type === "warning").flatMap((m) => plain(m.content, 300) || []).slice(0, 3) };
}

/** `client` is the one of the signed-in person: their country and their food rules are read with it. */
export async function findProducts(client: SupabaseClient, userId: string, query: ProductQuery, fetcher: typeof fetch = fetch): Promise<ProductAnswer> {
  if (refused(query.query)) throw new HttpError(422, "not_looked_for", "The app does not look for medicines, weight-loss pills, alcohol or tobacco.");
  const { data, error } = await client.from("user_settings").select("country_code").eq("user_id", userId).maybeSingle();
  if (error) throw unavailable("the country could not be read");
  const stored: unknown = data?.country_code, country = typeof stored === "string" && /^[A-Z]{2}$/.test(stored) ? stored : null;
  await enforceRateLimit("products:shops", 5, 1);
  const { hits, warnings } = await askShops(query, country, fetcher);
  const near = hits.filter((h) => !query.max || (h.price.currency === query.max.currency && h.price.amount <= mostOf(query)));
  // Only names can be checked here: a shop does not send the ingredients.
  const [asked, ...marked] = await markShoppingItems(client, userId, [{ name: query.query, identity: null }, ...near.map((hit) => ({ name: hit.title, identity: null, hit }))]);
  if ([asked, ...marked].some((item) => item.ruleMark?.verdict === "unknown")) throw new HttpError(503, "rules_unavailable", "Your food rules could not be read, so nothing is shown. Try again in a moment.");
  if (asked.ruleMark) return { products: [], leftOut: near.length, rule: asked.ruleMark.reason, country, warnings: [] };
  const allowed = marked.flatMap((item) => (item.ruleMark || !("hit" in item) ? [] : [item.hit]));
  if (query.sort === "price" && new Set(allowed.map((h) => h.price.currency)).size === 1) allowed.sort((a, b) => a.price.amount - b.price.amount);
  return { products: allowed.slice(0, SHOWN), leftOut: near.length - allowed.length, country, warnings };
}
