import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { readByIdBatches } from "@/lib/server/date-chunks";

export type RefRow = { id: string; kind: string; catalog_food_id: number | null; user_food_id: string | null };
export type OwnFoodRow = { id: string; name: string; catalog_food_id: number | null };
export type TasteRpcConfig = {
  badRequest: string; badRequestMsg: string; failed: string; failedMsg: string; rpcFailedMsg?: string;
  refusals: Record<string, [number, string, string]>;
  /** Omits raw RPC answer from error cause so sensitive keys never reach 5xx logs. */
  redactCause?: boolean;
};

export const uniqSorted = (xs: Iterable<string>): string[] => [...new Set(xs)].sort();
export const toErr = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String((error as { message?: unknown }).message));

export async function select<T>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw toErr(error);
  return (data ?? []) as T[];
}

export const loadRefs = (client: SupabaseClient, col: "id" | "user_food_id" | "catalog_food_id", ids: (string | number)[]) =>
  readByIdBatches(ids, (b) => select<RefRow>(client.from("food_refs").select("id,kind,catalog_food_id,user_food_id").in(col, b)));
// liveOnly keeps Favor aligned with SQL `_favor_family_refs`; history resolution omits it so deleted foods still resolve.
export const loadOwnFoods = (
  client: SupabaseClient, userId: string, col: "id" | "catalog_food_id", ids: (string | number)[], liveOnly = false,
) => readByIdBatches(ids, (b) => {
  const q = client.from("user_foods").select("id,name,catalog_food_id").eq("user_id", userId);
  return select<OwnFoodRow>((liveOnly ? q.is("deleted_at", null) : q).in(col, b));
});
export const loadCatalogNames = (client: SupabaseClient, ids: number[]) =>
  readByIdBatches(ids, (b) => select<{ catalog_food_id: number; description: string }>(
    client.from("catalog_food_revisions").select("catalog_food_id,description").in("catalog_food_id", b).eq("is_active", true)));

export const isSettingsRow = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) && typeof (v as { rev?: unknown }).rev === "number";
export const settingsRefusals = (e: { settingsNotSynced: string; settingsUnreadable: string }): Record<string, [number, string, string]> => ({
  settings_not_synced: [409, e.settingsNotSynced, "Your settings have not reached the server yet. Try again after it syncs."],
  settings_unreadable: [409, e.settingsUnreadable, "Your saved preferences could not be read, so nothing was changed."],
});

/** Runs a taste settings RPC, mapping 22023 to 400 and named status refusals to typed HttpErrors. */
export async function callTasteRpc<A extends { status?: string }, R>(
  client: SupabaseClient, rpc: string, args: Record<string, unknown>, cfg: TasteRpcConfig, parse: (a: A) => R | null,
): Promise<R> {
  const { data, error } = await client.rpc(rpc, args);
  if (error) {
    if ((error as { code?: string }).code === "22023") throw new HttpError(400, cfg.badRequest, cfg.badRequestMsg);
    throw new HttpError(502, cfg.failed, cfg.rpcFailedMsg ?? cfg.failedMsg, { cause: error });
  }
  const answer = data as A | null, hit = answer?.status ? cfg.refusals[answer.status] : undefined;
  if (hit) throw new HttpError(hit[0], hit[1], hit[2]);
  const parsed = answer ? parse(answer) : null;
  if (parsed !== null) return parsed;
  throw new HttpError(502, cfg.failed, cfg.failedMsg, { cause: cfg.redactCause ? { status: answer?.status } : answer });
}
