/** What the server and the phone say to each other about a Kroger cart. */
import { z } from "zod";
import { CART_MAX } from "@/lib/shopping/kroger/cart-result";

export const cartItemSchema = z.object({ upc: z.string().regex(/^\d{8,14}$/), quantity: z.number().int().min(1).max(12) }).strict();
export type CartItem = z.infer<typeof cartItemSchema>;
export const basketRequestSchema = z.object({
  periodId: z.uuid(), lat: z.number().finite().min(-90).max(90), lon: z.number().finite().min(-180).max(180),
}).strict();
export const cartRequestSchema = z.object({ items: z.array(cartItemSchema).min(1).max(CART_MAX) }).strict();

/** One product for one line of the list. Name, size and prices are as Kroger sent them. */
export const basketItemSchema = z.object({
  food: z.string(), upc: z.string(), product: z.string(), size: z.string().nullable(),
  regular: z.number(), sale: z.number().nullable(), quantity: z.number().int(),
  /** The pack could not be compared with what the list needs: the person looks at the amount. */
  guess: z.boolean(),
  /** The app cannot tell if it fits the food rules: it starts unticked. */
  check: z.boolean(),
});
export type BasketItem = z.infer<typeof basketItemSchema>;
/** `missing`: asked for, and no product there is that food. `notAsked`: what only the person can read, and more than one cart holds. `leftOut`: by the food rules. */
export const basketSchema = z.object({ items: z.array(basketItemSchema), missing: z.array(z.string()), notAsked: z.array(z.string()), leftOut: z.array(z.string()) });
export type KrogerBasket = z.infer<typeof basketSchema>;
