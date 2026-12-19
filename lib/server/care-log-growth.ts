import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { callCareRpc } from "@/lib/server/query-helpers";
import type { CareLogGrowthResult } from "@/lib/care/contract";

export async function readCareLogGrowth(
  client: SupabaseClient, userId: string, opId: string, zone: string,
): Promise<CareLogGrowthResult> {
  const data = await callCareRpc(client, "care_log_grew", { p_user_id: userId, p_op_id: opId, p_zone: zone },
    "care_log_grew_failed", "That could not be checked. Try again.", "That could not be checked.");
  const answer = data as { kind?: string | null; localDate?: string | null; grew?: boolean } | null;
  if (!answer || typeof answer.grew !== "boolean") {
    throw new HttpError(502, "care_log_grew_failed", "That could not be checked. Try again.", { cause: answer });
  }
  return { opId, kind: answer.kind ?? null, localDate: answer.localDate ?? null, grew: answer.grew };
}
