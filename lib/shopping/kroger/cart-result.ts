/** How the trip to Kroger's sign-in ended. It is in the address the person comes back to, and nothing else is. */
export const CART_RESULTS = ["added", "denied", "expired", "failed"] as const;
export type CartResult = (typeof CART_RESULTS)[number];
export type CartReturn = { result: CartResult; count: number };
export const CART_MAX = 50;

/** `/shop?kroger=added&count=12`, or null for any other address. Whoever wrote the link, it can only pick one of our own messages. */
export function cartReturn(search: string): CartReturn | null {
  const query = new URLSearchParams(search), result = CART_RESULTS.find((r) => r === query.get("kroger")), count = Number(query.get("count"));
  if (!result) return null;
  return { result, count: Number.isInteger(count) && count > 0 && count <= CART_MAX ? count : 0 };
}
