import { AccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { jsonInit } from "@/lib/shopping/client-http";
import { minorUnits, type ProductAnswer, type ProductHit, type ProductQuery } from "@/lib/shopping/products";

export const SHOPS_FAILED = "Shops cannot be searched right now. Check your connection and try again.";
/** What the shops have now. Nothing of it is kept: a price is only true at the moment it is asked for. */
export async function askShops(h: AccountHandle, query: ProductQuery): Promise<ProductAnswer> {
  let said: string | undefined;
  try {
    const res = await accountFetch(h, "/api/shopping/products", jsonInit("POST", query), { budget: "places" });
    const body = await accountJson<(Partial<ProductAnswer> & { message?: unknown }) | null>(h, res);
    if (Array.isArray(body?.products) && Array.isArray(body.warnings) && body.products.every((p) => typeof p?.title === "string" && typeof p.url === "string" && typeof p.price?.amount === "number" && typeof p.price.currency === "string")) return body as ProductAnswer;
    if (typeof body?.message === "string") said = body.message;
  } catch (cause) { if (cause instanceof AccountChanged) throw cause; }
  throw new Error(said ?? SHOPS_FAILED);
}

/** With the digits that the shops count by, not those of the browser, which rounds some currencies. */
const money = (amount: number, currency: string): string => {
  const digits = String(minorUnits(currency)).length - 1;
  return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount);
};
export const priceOf = ({ price: { amount, currency } }: Pick<ProductHit, "price">): string => money(amount / minorUnits(currency), currency);
/** For somebody who may not eat a food: how many the shops say nothing about, and how to look for one that says it. */
export function unsaidLine({ unsaid, products }: Pick<ProductAnswer, "unsaid" | "products">, query: string): string | null {
  if (!unsaid?.count || !Array.isArray(unsaid.foods) || !unsaid.foods.length) return null;
  const foods = new Intl.ListFormat("en-US", { type: "disjunction" }).format(unsaid.foods), hint = unsaid.foods.length === 1 && !/\bfree\b/i.test(query) ? ` Try “${foods} free ${query}”.` : "";
  return products.length ? `${unsaid.count} not shown: ${unsaid.count === 1 ? "its name does" : "their names do"} not say “free of ${foods}”.` : `No product here says in its name that it is free of ${foods}.${hint}`;
}
export const limitOf = ({ max }: ProductQuery): string | null => max ? money(max.amount, max.currency) : null;
