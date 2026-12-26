// Products from shops. The card asks for them itself: the message keeps only the search, and the model never sees a price or the text of a shop.
import { z } from "zod";
import { productQuerySchema, type ProductQuery } from "@/lib/shopping/products";

export const MAX_SEARCHES = 4;
/** An older card asks the shops only after a tap. */
export const FRESH_MS = 10 * 60_000;
export const productsBlockV1Schema = z.object({
  kind: z.literal("products"), v: z.literal(1), id: z.string().min(1), at: z.iso.datetime(), searches: z.array(productQuerySchema).min(1).max(MAX_SEARCHES),
}).strict();
export type ProductsBlockV1 = z.infer<typeof productsBlockV1Schema>;

/** What the model fills in. */
export const findProductsInput = z.object({ products: z.array(z.object({
  query: z.string().trim().min(2).max(80), max_price: z.number().positive().max(100_000).optional(), currency: z.string().regex(/^[A-Z]{3}$/).optional(), cheapest: z.boolean().optional(),
}).refine((p) => p.max_price === undefined || p.currency !== undefined, { message: "max_price needs its currency, for example USD" })).min(1).max(MAX_SEARCHES) });
export function searchesOf({ products }: z.infer<typeof findProductsInput>): ProductQuery[] {
  const seen = new Set<string>();
  return products.flatMap(({ query, max_price, currency, cheapest }) => {
    const words = query.replace(/[\p{C}\s]+/gu, " ").trim(), key = words.toLowerCase();
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ query: words, ...(max_price !== undefined && currency ? { max: { amount: max_price, currency } } : {}), ...(cheapest ? { sort: "price" as const } : {}) }];
  });
}

export const PRODUCTS_LINE = "[a card with products from shops:";
/** What the model reads later, so that "a cheaper one" is about these. */
export function productsLine(blocks: unknown): string | null {
  const [card] = (Array.isArray(blocks) ? blocks : []).flatMap((b) => { const p = productsBlockV1Schema.safeParse(b); return p.success ? [p.data] : []; });
  return card ? `${PRODUCTS_LINE} ${card.searches.map((s) => s.query).join("; ")}]` : null;
}
