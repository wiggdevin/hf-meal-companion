/** Static security headers and per-request nonce CSP builder. */
export type SecurityHeader = Readonly<{ key: string; value: string }>;
export const SECURITY_HEADERS: readonly SecurityHeader[] = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self)" },
];
export const securityHeaderRules = () => [{ source: "/:path*", headers: [...SECURITY_HEADERS] }];
export const CSP_ENFORCE = false;
export const PAGE_CSP_HEADER = CSP_ENFORCE ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only";
export const NONCE_HEADER = "x-nonce";
export const OSM_TILES = "https://tile.openstreetmap.org";
/** The pictures of products from shops. */
export const SHOP_IMAGES = "https://cdn.shopify.com";
export function makeNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}
function supabaseOrigins(url: string | undefined): string[] {
  if (!url) return [];
  try {
    const { protocol, host } = new URL(url);
    return protocol === "https:" || protocol === "http:"
      ? [`${protocol}//${host}`, `${protocol === "https:" ? "wss" : "ws"}://${host}`] : [];
  } catch { return []; }
}
export function pagePolicy(nonce: string, opts: { dev?: boolean; supabaseUrl?: string } = {}): string {
  const supabase = supabaseOrigins(opts.supabaseUrl);
  const https = supabase.filter((o) => o.startsWith("http"));
  const directives: [string, string[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", "'wasm-unsafe-eval'", ...(opts.dev ? ["'unsafe-eval'"] : [])]],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'", "blob:", "data:", ...https, OSM_TILES, SHOP_IMAGES]],
    ["media-src", ["'self'", "blob:", "data:"]],
    ["font-src", ["'self'", "data:"]],
    ["connect-src", ["'self'", ...supabase]],
    ["worker-src", ["'self'", "blob:"]],
    ["manifest-src", ["'self'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
    ["frame-ancestors", ["'none'"]],
  ];
  return directives.map(([name, values]) => `${name} ${values.join(" ")}`).join("; ");
}
