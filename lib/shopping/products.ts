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
export type ProductHit = { id: string; title: string; shop: string; host: string; url: string; price: { amount: number; currency: string }; image: string | null };
/** `leftOut`: how many the food rules took out. `rule`: what they asked for is itself against a rule. `country`: null when none is set, and then shops everywhere are searched. */
export type ProductAnswer = { products: ProductHit[]; leftOut: number; rule?: string; country: string | null; warnings: string[] };
