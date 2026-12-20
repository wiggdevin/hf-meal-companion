/** Shared water write path via `apply_sync_op` with CAS and `change_log` idempotency verification. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { uuidV5 } from "@/lib/foods/uuid5";
import { HttpError } from "@/lib/server/auth";
type PriorWaterChangeRow = { entity?: unknown; entity_key?: unknown; current?: { cups?: unknown } | null };
export async function writeWaterCups(
  client: SupabaseClient, userId: string, input: { date: string; cups: number; requestId: string; namespace: "mcp-water" | "today-water" },
): Promise<{ status: "applied" | "duplicate"; requestId: string; date: string; cups: number }> {
  const { date, cups, requestId, namespace } = input;
  const current = await client.from("water_log").select("rev").eq("user_id", userId).eq("local_date", date).maybeSingle();
  if (current.error) throw current.error;
  // `change_log` op ids are global; namespace by account and surface first.
  const opId = await uuidV5(userId, `${namespace}:${requestId}`);
  const { data, error } = await client.rpc("apply_sync_op", {
    p_user_id: userId,
    p_op: {
      op_id: opId, entity: "water_log", entity_id: date, payload: { cups },
      kind: current.data ? "update" : "create", base_rev: current.data?.rev ?? 0, client_ts: new Date().toISOString(),
    },
  });
  if (error) throw error;
  if (data?.status === "conflict") throw new HttpError(409, "conflict", "Water changed. Read again.");
  if (data?.status === "duplicate") {
    const prior = await client.from("change_log").select("entity,entity_key,current").eq("user_id", userId).eq("op_id", opId).maybeSingle();
    if (prior.error) throw prior.error;
    const row = prior.data as PriorWaterChangeRow | null;
    const storedCups = typeof row?.current?.cups === "number" ? row.current.cups : null;
    if (!row || row.entity !== "water_log" || row.entity_key !== date || storedCups !== cups) {
      throw new HttpError(409, "idempotency_conflict", "This requestId was already used for a different water log.");
    }
    return { status: "duplicate", requestId, date, cups };
  }
  if (data?.status !== "applied") throw new Error("Water unavailable");
  return { status: "applied", requestId, date, cups };
}
