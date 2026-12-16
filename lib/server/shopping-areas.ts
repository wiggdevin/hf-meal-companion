import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import {
  MAX_SAVED_AREAS_PER_USER,
  roundCoarseCoord,
  type SavedAreaDraft,
  type ShoppingAreaKind,
  type ShoppingSavedArea,
} from "@/lib/shopping/areas";

type DbRow = Record<string, unknown>;

function toArea(row: DbRow): ShoppingSavedArea {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    kind: row.kind === "travel" ? "travel" : "home",
    label: String(row.label),
    query: String(row.query),
    lat: row.lat == null ? null : Number(row.lat),
    lng: row.lng == null ? null : Number(row.lng),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function areaUnavailable(cause: unknown): never {
  throw new HttpError(503, "shopping_areas_unavailable", "Saved areas are unavailable. Try again shortly.", { cause });
}

export async function listSavedAreas(
  client: SupabaseClient,
  userId: string,
): Promise<ShoppingSavedArea[]> {
  const { data, error } = await client
    .from("shopping_saved_areas")
    .select("*")
    .eq("user_id", userId)
    .order("kind", { ascending: true })
    .order("updated_at", { ascending: false })
    .order("id", { ascending: true });
  if (error) areaUnavailable(error);
  return (data ?? []).map((row) => toArea(row as DbRow));
}

export async function saveArea(
  client: SupabaseClient,
  userId: string,
  draft: SavedAreaDraft,
): Promise<ShoppingSavedArea> {
  const existing = await listSavedAreas(client, userId);
  const updating = draft.id ? existing.find((row) => row.id === draft.id) : undefined;
  if (!updating && existing.length >= MAX_SAVED_AREAS_PER_USER) {
    throw new HttpError(
      400,
      "saved_areas_cap",
      `You can save at most ${MAX_SAVED_AREAS_PER_USER} areas. Remove an older area first.`,
    );
  }

  const lat = draft.lat != null ? roundCoarseCoord(draft.lat) : null;
  const lng = draft.lng != null ? roundCoarseCoord(draft.lng) : null;
  const now = new Date().toISOString();

  if (updating) {
    const { data, error } = await client
      .from("shopping_saved_areas")
      .update({
        kind: draft.kind,
        label: draft.label.trim(),
        query: draft.query.trim(),
        lat,
        lng,
        updated_at: now,
      })
      .eq("user_id", userId)
      .eq("id", updating.id)
      .select("*")
      .single();
    if (error) areaUnavailable(error);
    return toArea(data as DbRow);
  }

  const { data, error } = await client
    .from("shopping_saved_areas")
    .insert({
      ...(draft.id ? { id: draft.id } : {}),
      user_id: userId,
      kind: draft.kind,
      label: draft.label.trim(),
      query: draft.query.trim(),
      lat,
      lng,
      updated_at: now,
    })
    .select("*")
    .single();
  if (error) areaUnavailable(error);
  return toArea(data as DbRow);
}

export async function deleteSavedAreaById(
  client: SupabaseClient,
  userId: string,
  id: string,
): Promise<void> {
  const { error } = await client
    .from("shopping_saved_areas")
    .delete()
    .eq("user_id", userId)
    .eq("id", id);
  if (error) areaUnavailable(error);
}

export async function eraseSavedAreasByKind(
  client: SupabaseClient,
  userId: string,
  kind: ShoppingAreaKind,
): Promise<void> {
  const { error } = await client
    .from("shopping_saved_areas")
    .delete()
    .eq("user_id", userId)
    .eq("kind", kind);
  if (error) areaUnavailable(error);
}
