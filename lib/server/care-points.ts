import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { callCareRpc } from "@/lib/server/query-helpers";
import type { CareLedgerRow, CarePointsResponse } from "@/lib/care/contract";

const readFail = (cause: unknown) => new HttpError(502, "care_points_read_failed", "Seeds could not be read.", { cause });
export async function syncCarePoints(client: SupabaseClient, userId: string, localDate: string, zone: string): Promise<void> {
  await callCareRpc(client, "care_points_sync", { p_user_id: userId, p_local_date: localDate, p_zone: zone },
    "care_points_sync_failed", "Seeds could not be updated. Try again.", "That zone could not be used.");
}
export async function readCareBalance(client: SupabaseClient, userId: string): Promise<{ balance: number; pending: number }> {
  const { data, error } = await client.rpc("care_balance", { p_user_id: userId });
  const body = data as { balance?: unknown; pending?: unknown } | null;
  if (error || typeof body?.balance !== "number" || typeof body.pending !== "number") throw readFail(error ?? body);
  return { balance: body.balance, pending: body.pending };
}
type Row = { id: string; kind: string; delta: number; local_date: string; status: string; source: unknown };
export async function readCarePoints(client: SupabaseClient, userId: string, limit = 20): Promise<CarePointsResponse> {
  const [totals, recentRows] = await Promise.all([
    readCareBalance(client, userId),
    client.from("care_points_ledger").select("id, kind, delta, local_date, status, source")
      .eq("user_id", userId).order("created_at", { ascending: false }).limit(limit),
  ]);
  if (recentRows.error) throw readFail(recentRows.error);
  const recent: CareLedgerRow[] = ((recentRows.data ?? []) as Row[]).map((r) => ({
    id: r.id, kind: r.kind as CareLedgerRow["kind"], delta: r.delta, localDate: r.local_date,
    status: r.status as CareLedgerRow["status"],
    itemId: typeof (r.source as { itemId?: unknown })?.itemId === "string" ? (r.source as { itemId: string }).itemId : null,
  }));
  return { ...totals, recent };
}
