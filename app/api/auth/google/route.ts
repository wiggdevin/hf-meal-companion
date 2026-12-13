/** Start Google OAuth sign-in for web (Supabase SSR PKCE) or native Apple apps (ASWebAuthenticationSession PKCE). */
import { handleGoogleStart } from "@/lib/server/sign-in";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: Request): Promise<Response> {
  return handleGoogleStart(req);
}
