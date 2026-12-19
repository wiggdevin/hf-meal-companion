import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { dbResult, unavailable } from "@/lib/server/plan-shopping-shared";
import { MAX_SAVED_AREAS_PER_USER, roundCoarseCoord, type SavedAreaDraft, type ShoppingAreaKind, type ShoppingSavedArea } from "@/lib/shopping/areas";

type DbRow = Record<string, unknown>;
const fail = (cause: unknown): never => unavailable("shopping_areas_unavailable", "Saved areas are unavailable. Try again shortly.", cause);
const areas = (client: SupabaseClient) => client.from("shopping_saved_areas");
const toArea = (row: DbRow): ShoppingSavedArea => ({
  id: String(row.id), userId: String(row.user_id), kind: row.kind === "travel" ? "travel" : "home",
  label: String(row.label), query: String(row.query),
  lat: row.lat == null ? null : Number(row.lat), lng: row.lng == null ? null : Number(row.lng),
  createdAt: String(row.created_at), updatedAt: String(row.updated_at),
});
export async function listSavedAreas(client: SupabaseClient, userId: string): Promise<ShoppingSavedArea[]> {
  const data = await dbResult(areas(client).select("*").eq("user_id", userId)
    .order("kind", { ascending: true }).order("updated_at", { ascending: false }).order("id", { ascending: true }), fail);
  return (data ?? []).map((row) => toArea(row as DbRow));
}
export async function saveArea(client: SupabaseClient, userId: string, draft: SavedAreaDraft): Promise<ShoppingSavedArea> {
  const existing = await listSavedAreas(client, userId);
  const updating = draft.id ? existing.find((row) => row.id === draft.id) : undefined;
  if (!updating && existing.length >= MAX_SAVED_AREAS_PER_USER) {
    throw new HttpError(400, "saved_areas_cap", `You can save at most ${MAX_SAVED_AREAS_PER_USER} areas. Remove an older area first.`);
  }
  const fields = {
    kind: draft.kind, label: draft.label.trim(), query: draft.query.trim(),
    lat: draft.lat != null ? roundCoarseCoord(draft.lat) : null, lng: draft.lng != null ? roundCoarseCoord(draft.lng) : null,
    updated_at: new Date().toISOString(),
  };
  const data = await dbResult(updating
    ? areas(client).update(fields).eq("user_id", userId).eq("id", updating.id).select("*").single()
    : areas(client).insert({ ...(draft.id ? { id: draft.id } : {}), user_id: userId, ...fields }).select("*").single(), fail);
  return toArea(data as DbRow);
}
export async function deleteSavedAreaById(client: SupabaseClient, userId: string, id: string): Promise<void> {
  await dbResult(areas(client).delete().eq("user_id", userId).eq("id", id), fail);
}
export async function eraseSavedAreasByKind(client: SupabaseClient, userId: string, kind: ShoppingAreaKind): Promise<void> {
  await dbResult(areas(client).delete().eq("user_id", userId).eq("kind", kind), fail);
}
