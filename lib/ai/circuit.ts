/** Durable `ai_calls`-backed circuit breaker; five failures in 10m (or one permission_denied) open it. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { CALLER_ABORT_ERROR, type AiStatus } from "@/lib/ai/call-ledger";

const CIRCUIT_WINDOW_MS = 10 * 60 * 1000;
const CIRCUIT_THRESHOLD = 5;
const PERMISSION_DENIED_THRESHOLD = 1;
const PROVIDER_FAILURES: AiStatus[] = ["provider_error", "timeout", "error"];
/** Fails open on DB read errors (spend reservations handle fail-closed gating). */
export async function recentFailureCount(
  admin: SupabaseClient, provider: string, model?: string, statuses: readonly AiStatus[] = PROVIDER_FAILURES,
): Promise<number> {
  const windowStart = new Date(Date.now() - CIRCUIT_WINDOW_MS).toISOString();
  try {
    let query = admin.from("ai_calls").select("created_at, error").eq("provider", provider);
    if (model !== undefined) query = query.eq("model_id", model);
    const { data, error } = await query.in("status", statuses).gte("created_at", windowStart);
    if (error) return 0;
    return ((data ?? []) as { error?: unknown }[]).filter((r) => r.error !== CALLER_ABORT_ERROR).length;
  } catch {
    return 0;
  }
}

export async function assertCircuitClosed(
  admin: SupabaseClient, provider: string, model?: string, threshold = CIRCUIT_THRESHOLD,
): Promise<void> {
  const label = model ? `${provider} ${model}` : provider;
  // Google 403 denies the whole project across models; other providers stay model-scoped.
  const denied = await recentFailureCount(admin, provider, provider === "google" ? undefined : model, ["permission_denied"]);
  if (denied >= PERMISSION_DENIED_THRESHOLD) {
    throw new Error(`circuit open for ${label}: the provider denied this project's access`);
  }
  if ((await recentFailureCount(admin, provider, model)) >= threshold) {
    throw new Error(`circuit open for ${label}: ${threshold} failures in the last 10 minutes`);
  }
}
export { CIRCUIT_THRESHOLD, CIRCUIT_WINDOW_MS, PERMISSION_DENIED_THRESHOLD };
