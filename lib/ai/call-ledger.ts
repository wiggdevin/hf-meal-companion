/** Only writer of `ai_calls` rows (callModel and capture's hard-cap block). */
import type { SupabaseClient } from "@supabase/supabase-js";

/** Recorded under status "timeout" so circuit.ts excludes caller-initiated aborts. */
export const CALLER_ABORT_ERROR = "caller_abort";
export type ProviderResult = { text: string; inputTokens: number; outputTokens: number; usageKnown?: boolean };
export type AiStatus =
  "ok" | "schema_invalid" | "provider_error" | "timeout" | "blocked" | "error" | "permission_denied";
export type Billed = { inputTokens: number; outputTokens: number };
export type LedgerEntry = {
  userId: string; purpose: string; provider: string; model: string; sdkVersion: string;
  inputHash: string; started: number; status: AiStatus; billed: Billed | null; costUsd: number;
  error: string | null; spendReservationId?: string | null;
};

export function aiCallRow(entry: LedgerEntry): Record<string, unknown> {
  return {
    user_id: entry.userId, purpose: entry.purpose, provider: entry.provider, model_id: entry.model,
    sdk_version: entry.sdkVersion, input_tokens: entry.billed?.inputTokens ?? 0,
    output_tokens: entry.billed?.outputTokens ?? 0, latency_ms: Date.now() - entry.started,
    input_hash: entry.inputHash, cost_estimate: entry.costUsd, status: entry.status,
    error: entry.error,
    ...(entry.spendReservationId ? { spend_reservation_id: entry.spendReservationId } : {}),
  };
}

export async function writeAiCall(admin: SupabaseClient, row: Record<string, unknown>): Promise<void> {
  let error: unknown;
  try {
    ({ error } = await admin.from("ai_calls").insert(row));
  } catch (thrown) {
    error = thrown;
  }
  if (error) {
    console.error("ai_calls insert failed", {
      user_id: row.user_id, purpose: row.purpose, provider: row.provider, error,
    });
  }
}

export async function writeBlockedCall(admin: SupabaseClient, call: {
  userId: string; purpose: string; provider: string; model: string; sdkVersion: string;
  inputHash: string; error: string;
}): Promise<void> {
  await writeAiCall(admin, {
    user_id: call.userId, purpose: call.purpose, provider: call.provider, model_id: call.model,
    sdk_version: call.sdkVersion, input_hash: call.inputHash, cost_estimate: 0,
    status: "blocked", error: call.error,
  });
}
