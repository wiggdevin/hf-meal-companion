/** GET /api/dev/sign-in — local dev magic-link shortcut; 404 in production and on Vercel. */
import { adminClient } from "@/lib/server/admin";
import { devSignInAllowed } from "@/lib/server/dev-sign-in";
import { applyCookies, createRequestClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  if (!devSignInAllowed()) return new Response("Not found", { status: 404 });
  const { data, error } = await adminClient().auth.admin.generateLink({
    type: "magiclink", email: process.env.DEV_SIGN_IN_EMAIL as string,
  });
  if (error || !data?.properties?.hashed_token) {
    return new Response("dev sign-in: could not generate a link", { status: 500 });
  }
  const verified = await createRequestClient(req).auth.verifyOtp({
    token_hash: data.properties.hashed_token, type: "magiclink",
  });
  if (verified.error) return new Response(`dev sign-in: ${verified.error.message}`, { status: 500 });
  const location = new URL("/", new URL(req.url).origin).toString();
  return applyCookies(req, new Response(null, { status: 303, headers: { location } }));
}
