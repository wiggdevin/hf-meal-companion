import "server-only";
/** Finds products in Shopify shops, with the price of now. It buys nothing: the person opens the page of the shop and pays there.
 *  Shop MCP (https://shop.dev/docs/search): fixed origin, no key. Its rules: prices are not kept, links and pictures are used as they come. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { APP_NAME } from "@/lib/brand";
import { HttpError } from "@/lib/server/auth";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { SHOP_IMAGES } from "@/lib/security-headers";
import { loadShoppingRuleContext } from "@/lib/server/shopping-rule-marks";
import { alongWith, besides, namesFood, promisedBy, without } from "@/lib/shopping/name-claims";
import { LEFT_OPEN, type OpenFood } from "@/lib/shopping/known-words";
import { lookedFor, ofItsKind, ofItsKindIn, optionOfKind } from "@/lib/shopping/own-kind";
import { avoidedIn, contentsOf, inIt, named, personal, refused, wanted } from "@/lib/shopping/product-words";
import { minorUnits, type ProductAnswer, type ProductHit, type ProductQuery } from "@/lib/shopping/products";
import { withShoppingRuleMarks, type ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import { openIn } from "@/lib/shopping/unsaid-contents";

export const SHOP_ORIGIN = "https://mcp.shop.com/";
export const SHOP_BUDGET_MS = 8_000;
const MCP_VERSION = "2026-07-28", TOOL = "search_catalog", ASKED = 20, SHOWN = 6;
const unavailable = (why: string) => {
  console.warn(`[product-search] ${why}`);
  return new HttpError(503, "products_unavailable", "Shops cannot be searched right now. Try again in a moment.");
};

const Price = z.object({ amount: z.number().int().positive(), currency: z.string().regex(/^[A-Z]{3}$/) });
const Media = z.array(z.object({ type: z.string().optional(), url: z.string() })).optional().catch(undefined);
const Text = z.string().optional().catch(undefined), Description = z.union([z.string().transform((plain) => ({ plain, markdown: "", html: "" })), z.object({ plain: Text, markdown: Text, html: Text })]).optional().catch(undefined);
const Variant = z.object({
  id: z.string().min(1).max(200), price: Price, url: z.string(), media: Media, placement: z.unknown().optional(), title: Text, description: Description,
  options: z.array(z.object({ name: Text, label: Text, value: Text }).transform((o) => ({ of: o.name ?? "", label: o.label || o.value || "" })).catch({ of: "", label: "" })).optional().catch(undefined),
  availability: z.object({ available: z.boolean().optional() }).optional(), seller: z.object({ name: z.string().optional() }).optional(),
});
const Product = z.object({ title: z.string(), description: Description, placement: z.unknown().optional(), media: Media, variants: z.array(z.unknown()) });
const Answer = z.object({ result: z.object({ isError: z.boolean().optional(), structuredContent: z.object({
  products: z.array(z.unknown()), messages: z.array(z.object({ type: z.string(), content: z.string() }).catch({ type: "", content: "" })).optional().catch(undefined),
}) }) });

const plain = (text: string, max: number) => text.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, max).trim();
/** Only the page of a shop on the internet that a browser opens over https, exactly as the search gave it. */
function httpsUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password && /^(?:[a-z\d-]+\.)+[a-z][a-z\d-]+$/.test(url.hostname) && !/\.(?:local|localhost|internal|intranet|lan|home|corp)$/.test(url.hostname) ? url : null;
  } catch { return null; }
}
/** A product with what the shop says of it: the rules judge more than the title. `open`: what can be in it without a word of the shop. `warned`: whom the shop warns, whatever the name says. */
type Offer = ProductHit & { said: string[]; kinds: string[]; contents: string[]; open: OpenFood[]; warned: readonly OpenFood[] };
const wordsOf = (d: z.infer<typeof Description>) => d?.plain || d?.markdown || d?.html || "";
function offerOf(raw: unknown, fits: (price: ProductHit["price"]) => boolean, { query, sort }: ProductQuery): Offer | null {
  const product = Product.safeParse(raw); if (!product.success) return null;
  const { data } = product, title = plain(data.title, 140);
  // A placement is an advertisement. This search asks for none, so none is shown as if it were a result.
  if (!title || data.placement) return null;
  // Read once: the kinds of a product mostly say the same.
  const texts = new Map<string, string[]>();
  const read = (text: string) => { const known = texts.get(text); if (known) return known; const now = contentsOf(text); texts.set(text, now); return now; };
  const offers = data.variants.flatMap((one): Offer[] => {
    const variant = Variant.safeParse(one); if (!variant.success) return [];
    const { id, price, url, availability, placement, seller, media, options: kinds = [], description } = variant.data, options = kinds.map(({ label }) => label), page = httpsUrl(url);
    const name = plain(variant.data.title ?? "", 80), kind = !name || name === title || /^default title$/i.test(name) ? options.map((o) => plain(o, 40)).filter((l) => l && !/^default title$/i.test(l)).join(" / ") : name;
    if (!page || availability?.available === false || placement || refused(`${data.title} ${kind}`)) return [];
    const image = [...media ?? [], ...data.media ?? []].find((m) => (m.type ?? "image") === "image" && httpsUrl(m.url)?.origin === SHOP_IMAGES), host = page.hostname.replace(/^www\./, "");
    // The title of a variant is mostly its options in one line. What is more in it has no name, so nobody knows what it is about.
    const more = (variant.data.title ?? "").split(" / ").map((one) => one.replace(data.title, " ").trim()).filter((one) => one && !options.includes(one)), all = [...kinds, ...more.map((label) => ({ of: "", label }))];
    const said = [data.title, ...(variant.data.title ? [variant.data.title] : []), ...options], about = [...new Set([wordsOf(data.description), wordsOf(description)])], promises = promisedBy(data.title, all), its = ofItsKind(data.title, promises), shop = plain(seller?.name ?? "", 60);
    return [{ id, title, kind: kind || null, shop: shop || host, host, url, price, image: image?.url ?? null,
      said: [data.title, ...all.flatMap((one) => without(one) ? [] : [one.label, namesFood(one)])].map((name) => besides(name, promises)), kinds: [its.name, ...all.flatMap((one) => optionOfKind(one, its.own, promises, data.title))],
      contents: about.flatMap((text) => read(ofItsKindIn(text, its.own, promises, data.title))), ...openIn({ said: [...said, ...all.map((one) => alongWith(one, data.title)).filter(Boolean)], query, about, promises, options: [data.title, ...all.map(({ of, label }) => `${of ? `${of}: ` : ""}${label.replace(/\s*[+(]*\s*[$€£]\s?\d.*$/, "")}`)] }) }];
  });
  const first = offers.find((o) => fits(o.price)) ?? offers[0] ?? null;
  return sort === "price" && first ? offers.filter((o) => o.price.currency === first.price.currency).reduce((low, o) => o.price.amount < low.price.amount ? o : low, first) : first;
}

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

async function askShops(query: ProductQuery, country: string | null, fits: (price: ProductHit["price"]) => boolean, fetcher: typeof fetch): Promise<{ offers: Offer[]; warnings: string[] }> {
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
  const offers = products.flatMap((p) => offerOf(p, fits, query) ?? []);
  if (products.length && !offers.length) console.warn("[product-search] no product of the answer can be shown");
  return { offers, warnings: messages.filter((m) => m.type === "warning").flatMap((m) => { const said = plain(m.content, 300); return said ? `From the shop search: ${said}` : []; }).slice(0, 3) };
}

/** Why the food rules leave these words out, or null. Only words can be judged: a shop sends no label. */
function against(said: readonly string[], contents: readonly string[], rules: ShoppingRuleContext, judged = said): string | null {
  // Vegan cheese is no milk for the rules, and still a cheese for somebody who has cheese on Avoid.
  const kinds = judged.map(inIt).filter(Boolean), avoided = avoidedIn([...said.map(named), ...kinds, ...contents].join(" | "), rules.avoid?.names ?? []);
  const [item] = withShoppingRuleMarks([{ name: kinds[0] ?? "", identity: null, sources: [...kinds, ...contents, ...avoided].map((ingredientName) => ({ ingredientName })) }], rules);
  return item.ruleMark?.reason ?? null;
}

/** The foods that they may not eat and that a shop often does not name. Not for a food that they only put on Avoid. Of how a person eats, fish is not asked: nobody hides it in pasta, so there only an allergy asks. */
function askedOf(rules: ShoppingRuleContext) {
  const eats: ShoppingRuleContext = { ...rules, avoid: { refIds: new Set(), names: new Set(), foodDbIds: new Set() } }, allergy: ShoppingRuleContext = { ...eats, evidence: { status: "ready", preferenceFlags: [], facts: new Map() } };
  return LEFT_OPEN.filter(({ food }) => against([food], [], food === "fish" || food === "shrimp" ? allergy : eats) !== null);
}

/** `client` is the one of the signed-in person: their country and their food rules are read with it. */
export async function findProducts(client: SupabaseClient, userId: string, query: ProductQuery, fetcher: typeof fetch = fetch): Promise<ProductAnswer> {
  if (refused(query.query)) throw new HttpError(422, "not_looked_for", "The app does not look for medicines, weight-loss pills, alcohol or tobacco.");
  if (personal(query.query)) throw new HttpError(422, "not_looked_for", "Only the name of a product goes to the shops. Try again with just that.");
  const [{ data, error }, rules] = await Promise.all([client.from("user_settings").select("country_code").eq("user_id", userId).maybeSingle(), loadShoppingRuleContext(client, userId, [])]);
  if (error) throw unavailable("the country could not be read");
  if (!rules.profile || !rules.avoid || rules.evidence.status !== "ready") throw new HttpError(503, "rules_unavailable", "Your food rules could not be read, so nothing is shown. Try again in a moment.");
  const stored: unknown = data?.country_code, country = typeof stored === "string" && /^[A-Z]{2}$/.test(stored) ? stored : null;
  const promises = promisedBy(query.query, []), asked = besides(query.query, promises), rule = against([wanted(asked)], [], rules, [wanted(lookedFor(query.query, promises))]);
  if (rule) return { products: [], leftOut: 0, rule, country, warnings: [] };
  await enforceRateLimit("products:shops", 5, 1);
  const { max } = query, inTheirMoney = (o: Pick<ProductHit, "price">) => !max || o.price.currency === max.currency;
  const { offers, warnings } = await askShops(query, country, (price) => inTheirMoney({ price }) && price.amount <= mostOf(query), fetcher);
  const near = offers.filter((o) => inTheirMoney(o) && o.price.amount <= mostOf(query)), other = offers.filter((o) => !inTheirMoney(o));
  if (max && other.length) warnings.push(`${other.length} not shown: the price is in ${[...new Set(other.map((o) => o.price.currency))].join(" or ")}, so your limit in ${max.currency} says nothing about it.`);
  const foods = askedOf(rules), fitting = near.filter((o) => against(o.said, o.contents, rules, o.kinds) === null && !foods.some(({ food }) => o.warned.includes(food))), allowed = fitting.filter((o) => !foods.some(({ food }) => o.open.includes(food))), oneCurrency = new Set(allowed.map((o) => o.price.currency)).size < 2;
  if (query.sort === "price" && oneCurrency) allowed.sort((a, b) => a.price.amount - b.price.amount);
  if (query.sort === "price" && !oneCurrency) warnings.push("These prices are in more than one currency, so the cheapest is not always first.");
  return { products: allowed.slice(0, SHOWN).map(({ said: _said, kinds: _kinds, contents: _contents, open: _open, warned: _warned, ...hit }) => hit), leftOut: near.length - fitting.length, country, warnings,
    ...(fitting.length > allowed.length ? { unsaid: { count: fitting.length - allowed.length, foods: foods.filter(({ food }) => fitting.some((o) => o.open.includes(food))).map(({ called }) => called) } } : {}) };
}
