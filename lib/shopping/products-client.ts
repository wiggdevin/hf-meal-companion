import { AccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { jsonInit } from "@/lib/shopping/client-http";
import { minorUnits, type ProductAnswer, type ProductHit, type ProductQuery } from "@/lib/shopping/products";

export const SHOPS_FAILED = "Shops cannot be searched right now. Check your connection and try again.";
/** A mark that cannot be read must not pass for a product without one. */
const unmarkedOrNamed = (check: unknown): boolean => check === undefined || (Array.isArray(check) && check.length > 0 && check.every((food) => typeof food === "string"));
/** What the shops have now. Nothing of it is kept: a price is only true at the moment it is asked for. */
export async function askShops(h: AccountHandle, query: ProductQuery): Promise<ProductAnswer> {
  let said: string | undefined;
  try {
    const res = await accountFetch(h, "/api/shopping/products", jsonInit("POST", query), { budget: "places" });
    const body = await accountJson<(Partial<ProductAnswer> & { message?: unknown }) | null>(h, res);
    if (Array.isArray(body?.products) && Array.isArray(body.warnings) && body.products.every((p) => typeof p?.title === "string" && typeof p.url === "string" && typeof p.price?.amount === "number" && typeof p.price.currency === "string" && unmarkedOrNamed(p.check))) return body as ProductAnswer;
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
/** Beside "Not verified": what they have to look for, because nobody but the shop can say it. */
export const labelLine = (foods: readonly string[]): string => `Check the label for ${new Intl.ListFormat("en-US", { type: "disjunction" }).format(foods)}.`;
export const limitOf = ({ max }: ProductQuery): string | null => max ? money(max.amount, max.currency) : null;
