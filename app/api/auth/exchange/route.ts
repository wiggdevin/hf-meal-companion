/** Exchange a native PKCE authorization code with Supabase Auth and write standard session cookies. */
import { handlePkceExchange } from "@/lib/server/sign-in";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(req: Request): Promise<Response> {
  return handlePkceExchange(req);
}
