import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
const ROOT = process.cwd();
const IDENTITY = /\b(requireUser|requireRecipeUser|withTokenUser|resolveSourceByToken|cronSecretOk|bearerOk|requireOpsKey)\s*\(/;
const BODY_LIMIT = /\b(readJson|readCappedText|readCappedBody|rejectDeclaredOversize|readLimited)\s*\(|content-length|byteLength/i;
const RATE_LIMIT = /\benforceRateLimit\s*\(/;
const READS_BODY = /\b(req|request)\.(json|text|formData|arrayBuffer|blob)\s*\(|\b(req|request)\.body\b|\breadJson\s*\(|readCapped/;
const BODY_METHODS = new RegExp("export (?:async )?function (POST|PUT|PATCH|DELETE)\\b" +
  "|export const (POST|PUT|PATCH|DELETE)\\b|export \\{[^}]*\\bas (POST|PUT|PATCH|DELETE)\\b");
type Property = "identity" | "bodyLimit" | "rateLimit";
const SIGN_IN_ID = "Sign-in is how a session starts; no session exists yet.";
const signInRl = (n: number) =>
  `Limited through lib/server/sign-in.ts (signInLimitKey, ${n} per 10 min per IP), not called in the route itself.`;
const DEV_ONLY = "Local development only: answers 404 in production and on any Vercel environment.";
const FLAG_RL = "A boolean flag read behind the session; one environment-variable check, no database read, so no limiter.";
const EXEMPT: Record<string, Partial<Record<Property, string>>> = {
  ...Object.fromEntries(["otp", "password", "verify"].map((r) =>
    [`app/api/auth/${r}/route.ts`, { identity: SIGN_IN_ID, rateLimit: signInRl(10) }])),
  ...Object.fromEntries(["onboarding/profile-pilot", "rebalance/access", "recipes/access", "account/delete/enabled",
    "profile/taste/enabled"].map((r) => [`app/api/${r}/route.ts`, { rateLimit: FLAG_RL }])),
  "app/api/health/route.ts": { identity: "Uptime monitor probe: no session, no user data, no-store; limited per IP." },
  "app/api/warm/route.ts": { identity: "Foreground warm ping: no read and no write; limited per IP." },
  "app/api/auth/google/route.ts": { identity: SIGN_IN_ID, rateLimit: signInRl(20) },
  "app/api/auth/exchange/route.ts": {
    identity: "PKCE OAuth exchange creates the session; no session exists yet.", rateLimit: signInRl(10) },
  "app/api/dev/sign-in/route.ts": { identity: DEV_ONLY, rateLimit: DEV_ONLY },
  "app/api/calendar/callback/route.ts": {
    identity: "Google redirects here, without our account header: the signed-in session must match the account of the single-use oauth_states row; limited per IP." },
  "app/api/calendar/feed/[file]/route.ts": {
    identity: "A calendar app reads it signed out: the 256-bit token in the address is the credential, looked up by its hash; one 404 for all others; limited per IP." },
  "app/api/client-errors/route.ts": {
    identity: "Crash reports from a signed-out page too; allowlisted fields only, 4 KB cap, 30 per minute per IP." },
  "app/api/billing/webhook/route.ts": {
    identity: "Payment provider callback: the signature over the raw body is the credential; 404 while membership is off.",
    rateLimit: "One signature check on a capped body before any database call; a limit would drop genuine payment events." },
  "app/api/ops/v1/events/delivery/route.ts": {
    identity: "Email provider callback: the signature over the raw body is the credential; 404 while membership is off.",
    rateLimit: "One signature check on a capped body before any database call; a limit would drop genuine bounces and complaints." },
  "app/api/health/oura/callback/route.ts": {
    identity: "Oura redirects here, without our account header: the signed-in session must match the account of the single-use oauth_states row; limited per IP." },
  "app/api/shopping/kroger/callback/route.ts": {
    identity: "Kroger redirects here, without our account header: the signed-in session must match the account in the sealed, 10-minute HttpOnly cart cookie bound to state; used once; limited per IP." },
  "app/auth/callback/route.ts": {
    identity: "Magic-link landing: the one-time code in the URL is the credential, exchanged for a session; limited per IP." },
  "app/api/foods/world/invitation/route.ts": { rateLimit: "A short per-account read behind the session; no model call, no fan-out." },
  "app/api/recipes/[id]/route.ts": {
    rateLimit: "One recipe read by primary key behind the session and the recipe pilot gate; no model call." },
  "app/api/recipes/favorites/route.ts": {
    rateLimit: "The caller's own favourites list behind the session and the pilot gate; no model call." },
};
const files = ["app/api", "app/auth"].flatMap((d) => (readdirSync(path.join(ROOT, d), { recursive: true }) as string[])
  .filter((f) => /(^|\/)route\.ts$/.test(f)).map((f) => path.join(d, f)));
export const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
export const gapsOf = (source: string): Property[] => {
  const own = stripComments(source);
  return [...(!IDENTITY.test(own) ? ["identity" as const] : []),
    ...(BODY_METHODS.test(own) && READS_BODY.test(own) && !BODY_LIMIT.test(own) ? ["bodyLimit" as const] : []),
    ...(!RATE_LIMIT.test(own) ? ["rateLimit" as const] : [])];
};
const gaps = (file: string) => gapsOf(readFileSync(path.join(ROOT, file), "utf8"));
it("finds routes and enforces identity, body limit, and rate limit or exemption", () => {
  expect(files.length).toBeGreaterThan(100);
  expect(files.flatMap((f) => gaps(f).filter((p) => !EXEMPT[f]?.[p]).map((p) => `${f}: no ${p}`))).toEqual([]);
});
it("lists no exemption that is unneeded, unknown or unexplained", () => {
  expect(Object.entries(EXEMPT).flatMap(([file, props]) => {
    if (!files.includes(file)) return [`${file}: no such route`];
    const missing = gaps(file);
    return Object.entries(props).flatMap(([prop, reason]) => [
      ...(!reason || reason.trim().length < 20 ? [`${file}: ${prop} needs a reason`] : []),
      ...(!missing.includes(prop as Property) ? [`${file}: ${prop} is no longer missing`] : []),
    ]);
  })).toEqual([]);
});
it("flags what a route only imports or mentions (the matrix can fail)", () => {
  const bare = "export async function POST(req: Request) { return Response.json(await req.json()); }";
  const importOnly = "import { HttpError, requireUser } from \"@/lib/server/auth\";\n" +
    "// requireUser(req); enforceRateLimit(k, 1, 1); readJson(req, S, 10)\n" + bare;
  const ok = "export async function POST(req: Request) { await requireUser(req); " +
    "await enforceRateLimit(\"k\", 1, 1); return Response.json(await readJson(req, S, 10)); }";
  expect([gapsOf(bare), gapsOf(importOnly), gapsOf(ok)])
    .toEqual([["identity", "bodyLimit", "rateLimit"], ["identity", "bodyLimit", "rateLimit"], []]);
});
