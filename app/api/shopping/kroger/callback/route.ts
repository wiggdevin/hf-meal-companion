/** GET /api/shopping/kroger/callback: back from Kroger's sign-in. Adds the products to the cart, once, and returns to Shop. */
import { addToCart, krogerConfig } from "@/lib/server/kroger";
import { clearCartCookie, openCart, readCartCookie, rememberFor } from "@/lib/server/kroger-state";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { hashToken } from "@/lib/server/tokens";
import type { CartResult } from "@/lib/shopping/kroger/cart-result";
import { applyCookies, createRequestClient } from "@/lib/supabase/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function back(req: Request, result: CartResult, count = 0): Response {
  const url = new URL("/shop", req.url);
  url.searchParams.set("kroger", result);
  if (count) url.searchParams.set("count", String(count));
  return applyCookies(req, new Response(null, { status: 303, headers: { location: url.toString(), "cache-control": "no-store",
    "set-cookie": clearCartCookie(url.protocol === "https:") } }));
}
export async function GET(req: Request): Promise<Response> {
  try {
    await enforceRateLimit(`shopping-kroger-callback:${requestIp(req)}`, 20, 3600);
    const config = krogerConfig(), query = new URL(req.url).searchParams;
    if (!config) return back(req, "failed");
    // Only the browser that started this sign-in has the cookie. It says what to add, and for which account.
    const state = query.get("state"), cart = openCart(readCartCookie(req), state, config.secret);
    if (!cart || !state) return back(req, "expired");
    const { data } = await createRequestClient(req).auth.getClaims();
    if (data?.claims?.sub !== cart.user) return back(req, "expired");
    // A second press on Kroger's page can bring a second answer. Only the first one counts: the next cannot say if foods were added.
    await enforceRateLimit(`shopping-kroger-cart:${hashToken(state).toString("hex")}`, 1, rememberFor(cart.until));
    const code = query.get("code");
    if (query.get("error") || !code) return back(req, "denied");
    await addToCart(config, code, cart.items);
    return back(req, "added", cart.items.length);
  } catch { return back(req, "failed"); }
}
