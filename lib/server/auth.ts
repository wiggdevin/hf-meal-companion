import type { SupabaseClient } from "@supabase/supabase-js";
import { createRequestClient } from "@/lib/supabase/server";

export class HttpError extends Error {
  constructor(
    public status: number, public code: string, message?: string, options?: { cause?: unknown },
  ) {
    super(message ?? code, options);
    this.name = "HttpError";
  }
}

export const ACCOUNT_HEADER = "x-smc-account";

/** Verifies JWT signature via getClaims (never getSession) and enforces matching account header. */
export async function requireUser(req: Request): Promise<{ userId: string; client: SupabaseClient }> {
  const client = createRequestClient(req);
  const { data, error } = await client.auth.getClaims();
  const userId = data?.claims?.sub;
  if (error || typeof userId !== "string" || userId.length === 0) {
    throw new HttpError(401, "unauthorized", "Sign in to continue.");
  }
  const claimed = req.headers.get(ACCOUNT_HEADER);
  if (claimed === null) {
    throw new HttpError(401, "account_header_required", "This app was updated. Reload to continue.");
  }
  if (claimed !== userId) {
    throw new HttpError(409, "account_mismatch", "This request belongs to another account on this device.");
  }
  return { userId, client };
}
