/** GET /api/shopping/kroger/callback: back from Kroger's sign-in. Adds the products to the cart, once, and returns to Shop. */
import { addToCart, krogerConfig } from "@/lib/server/kroger";
import { clearCartCookie, openCart, readCartCookie } from "@/lib/server/kroger-state";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import type { CartResult } from "@/lib/shopping/kroger/cart-result";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function back(req: Request, result: CartResult, count = 0): Response {
  const url = new URL("/shop", req.url);
  url.searchParams.set("kroger", result);
  if (count) url.searchParams.set("count", String(count));
  return new Response(null, { status: 303, headers: { location: url.toString(), "cache-control": "no-store",
    "set-cookie": clearCartCookie(url.protocol === "https:") } });
}
export async function GET(req: Request): Promise<Response> {
  try {
    await enforceRateLimit(`shopping-kroger-callback:${requestIp(req)}`, 20, 3600);
    const config = krogerConfig(), query = new URL(req.url).searchParams;
    if (!config) return back(req, "failed");
    // The cookie is the identity: only the browser that started this sign-in has it, and it says what to add.
    const items = openCart(readCartCookie(req), query.get("state"), config.secret);
    if (!items) return back(req, "expired");
    const code = query.get("code");
    if (query.get("error") || !code) return back(req, "denied");
    await addToCart(config, code, items);
    return back(req, "added", items.length);
  } catch { return back(req, "failed"); }
}
