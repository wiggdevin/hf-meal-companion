/** A search for a product in shops: what the coach's card asks for, and what comes back. Nothing of the answer is kept. */
import { z } from "zod";

export const productQuerySchema = z.object({
  query: z.string().trim().min(2).max(80).regex(/^[^\p{C}]*$/u),
  /** The most they want to pay for one, in whole units of money: { amount: 30, currency: "USD" }. */
  max: z.object({ amount: z.number().positive().max(100_000), currency: z.string().regex(/^[A-Z]{3}$/) }).strict().optional(),
  sort: z.literal("price").optional(),
}).strict();
export type ProductQuery = z.infer<typeof productQuerySchema>;

/** `price.amount` counts the smallest unit of the currency, so 2999 USD is $29.99. `host` is where the link leads. */
/** `kind` is the flavour or the size: the link opens that one. */
export type ProductHit = { id: string; title: string; kind: string | null; shop: string; host: string; url: string; price: { amount: number; currency: string }; image: string | null };
/** `leftOut`: how many the food rules took out. `unsaid`: how many more, because their name does not say that they are free of these foods, which they may not eat. `rule`: what they asked for is itself against a rule. `country`: null when none is set, and then shops everywhere are searched. */
export type ProductAnswer = { products: ProductHit[]; leftOut: number; unsaid?: { count: number; foods: string[] }; rule?: string; country: string | null; warnings: string[] };

/** ISO 4217, which the shops count by. A browser rounds the prices of some more currencies, so its number is not the one to use. */
const DIGITS: Record<string, number> = { ...Object.fromEntries("BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF".split(" ").map((c) => [c, 0])), ...Object.fromEntries("BHD IQD JOD KWD LYD OMR TND".split(" ").map((c) => [c, 3])), CLF: 4, UYW: 4 };
/** How many of the smallest unit one whole unit of money has: 100 for dollars, 1 for yen. */
export const minorUnits = (currency: string): number => 10 ** (DIGITS[currency] ?? 2);
