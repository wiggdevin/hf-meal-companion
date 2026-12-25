import { AccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import { jsonInit } from "@/lib/shopping/client-http";
import type { ProductAnswer, ProductHit, ProductQuery } from "@/lib/shopping/products";

export const SHOPS_FAILED = "Shops cannot be searched right now. Check your connection and try again.";
/** What the shops have now. Nothing of it is kept: a price is only true at the moment it is asked for. */
export async function askShops(h: AccountHandle, query: ProductQuery): Promise<ProductAnswer> {
  let said: string | undefined;
  try {
    const res = await accountFetch(h, "/api/shopping/products", jsonInit("POST", query), { budget: "places" });
    const body = await accountJson<(Partial<ProductAnswer> & { message?: unknown }) | null>(h, res);
    if (res.ok && Array.isArray(body?.products)) return body as ProductAnswer;
    if (typeof body?.message === "string") said = body.message;
  } catch (cause) { if (cause instanceof AccountChanged) throw cause; }
  throw new Error(said ?? SHOPS_FAILED);
}

const money = (amount: number, currency: string, small: boolean): string => {
  const form = new Intl.NumberFormat("en-US", { style: "currency", currency });
  return form.format(small ? amount / 10 ** (form.resolvedOptions().maximumFractionDigits ?? 2) : amount);
};
export const priceOf = ({ price }: Pick<ProductHit, "price">): string => money(price.amount, price.currency, true);
export const limitOf = ({ max }: ProductQuery): string | null => max ? money(max.amount, max.currency, false) : null;
