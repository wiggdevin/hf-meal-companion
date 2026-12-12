/**
 * Saved stores (Phase 20 2a, spec D2/D3, migration 20270112090000): the stores a person saved and
 * each one's walk order. A signed-in user can only select `user_stores`; every write here runs on
 * the service client with the session user's id (the route has already passed `requireRecipeUser`),
 * so the table cannot be written from a browser. The 12-store cap is a trigger, not code here: this
 * module only turns its refusal into a 409.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { fetchAllRows } from "@/lib/server/paged-read";
import { AISLES, type Aisle } from "@/lib/foods/aisle";
import {
  MAX_SAVED_STORES, STORE_ID_MAX, STORE_NAME_MAX, validOrder, type SavedStore,
} from "@/lib/shopping/saved-stores";

const COLUMNS = "place_id,name,lat,lon,aisle_order,suggested_order,suggested_at,rev";
type Row = {
  place_id: string; name: string; lat: number | null; lon: number | null;
  aisle_order: Aisle[] | null; suggested_order: Aisle[] | null; suggested_at: string | null; rev: number;
};

const placeId = z.string().min(1).max(STORE_ID_MAX);
const name = z.string().trim().min(1).max(STORE_NAME_MAX);
const order = z.array(z.enum(AISLES.map((row) => row.id) as [Aisle, ...Aisle[]]))
  .refine(validOrder, "order must hold distinct section ids");
const suggestedAt = z.string().datetime({ offset: true });

export const PutStore = z.strictObject({
  placeId, name, lat: z.number().min(-90).max(90).optional(), lon: z.number().min(-180).max(180).optional(),
}).refine((body) => (body.lat === undefined) === (body.lon === undefined), "lat and lon go together");
export const DeleteStore = z.strictObject({ placeId });
export const PatchStore = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("suggest"), placeId, order }),
  z.strictObject({ op: z.literal("set_order"), placeId, order: order.nullable(), rev: z.number().int().min(1) }),
  z.strictObject({ op: z.literal("accept_suggestion"), placeId, suggestedAt }),
  z.strictObject({ op: z.literal("dismiss_suggestion"), placeId, suggestedAt }),
]);
/** What a phone sends once to move its browser-stored picks onto the account. */
export const ImportStores = z.strictObject({
  stores: z.array(z.strictObject({ id: placeId.nullable(), name: z.string().trim().min(1).max(STORE_NAME_MAX) }))
    .max(20),
});

function unavailable(error: unknown): never {
  throw new HttpError(503, "shopping_unavailable", "Shopping is unavailable. Try again shortly.",
    { cause: error });
}

const isCap = (error: { message?: string } | null) => error?.message === "user_stores_cap";
const capReached = () => new HttpError(409, "store_limit",
  `You can save up to ${MAX_SAVED_STORES} stores. Remove one to add another.`);
const absent = () => new HttpError(404, "store_not_found", "That store is not saved.");

function store(row: Row): SavedStore {
  return { placeId: row.place_id, name: row.name, lat: row.lat, lon: row.lon,
    aisleOrder: row.aisle_order, suggestedOrder: row.suggested_order, suggestedAt: row.suggested_at,
    rev: row.rev };
}

/** Every saved store of the account, by name. */
export async function listStores(client: SupabaseClient, userId: string): Promise<SavedStore[]> {
  try {
    const rows = await fetchAllRows<Row>((from, to) =>
      client.from("user_stores").select(COLUMNS).eq("user_id", userId)
        .order("name").order("place_id").range(from, to));
    return rows.map(store);
  } catch (error) { return unavailable(error); }
}

async function readOne(userId: string, id: string): Promise<Row | null> {
  const { data, error } = await adminClient().from("user_stores").select(COLUMNS)
    .eq("user_id", userId).eq("place_id", id).maybeSingle();
  if (error) unavailable(error);
  return data as Row | null;
}

/** Saves a store, or renames and re-pins one already saved. */
export async function putStore(userId: string, body: z.infer<typeof PutStore>): Promise<SavedStore> {
  const admin = adminClient();
  const fields = { name: body.name, lat: body.lat ?? null, lon: body.lon ?? null };
  const existing = await readOne(userId, body.placeId);
  if (!existing) {
    const created = await admin.from("user_stores").insert({
      user_id: userId, place_id: body.placeId, ...fields }).select(COLUMNS).single();
    if (!created.error) return store(created.data as Row);
    if (isCap(created.error)) throw capReached();
    // A second tab saved it first: fall through to the update below.
    if (created.error.code !== "23505") unavailable(created.error);
  }
  const updated = await admin.from("user_stores").update(fields)
    .eq("user_id", userId).eq("place_id", body.placeId).select(COLUMNS).maybeSingle();
  if (updated.error) unavailable(updated.error);
  if (!updated.data) throw absent();
  return store(updated.data as Row);
}

/** Removes a store; its lines go back to "No store" through the foreign key. Removing one that is gone is fine. */
export async function deleteStore(userId: string, id: string): Promise<void> {
  const { error } = await adminClient().from("user_stores").delete()
    .eq("user_id", userId).eq("place_id", id);
  if (error) unavailable(error);
}

/**
 * Moves browser-stored picks onto the account. Inserts only: a store already saved keeps its name,
 * pin and order, and a store the person removed (its tombstone) is not brought back by an old phone.
 * A pick with no id is dropped on purpose. A pick the 12-store cap refuses is not handled: the
 * answer is then a 409, after the others are saved, so the phone keeps its copy and tries again once
 * a store is removed.
 */
export async function importStores(userId: string, body: z.infer<typeof ImportStores>): Promise<SavedStore[]> {
  const admin = adminClient();
  const ids = [...new Set(body.stores.flatMap((pick) => (pick.id === null ? [] : [pick.id])))];
  const removed = new Set<string>();
  if (ids.length > 0) {
    const { data, error } = await admin.from("user_store_tombstones").select("place_id")
      .eq("user_id", userId).in("place_id", ids);
    if (error) unavailable(error);
    for (const row of (data ?? []) as { place_id: string }[]) removed.add(row.place_id);
  }
  const seen = new Set<string>();
  let refused = false;
  for (const pick of body.stores) {
    if (pick.id === null || seen.has(pick.id) || removed.has(pick.id)) continue;
    seen.add(pick.id);
    const { error } = await admin.from("user_stores").upsert(
      [{ user_id: userId, place_id: pick.id, name: pick.name }],
      { onConflict: "user_id,place_id", ignoreDuplicates: true });
    if (isCap(error)) { refused = true; continue; }
    if (error) unavailable(error);
  }
  if (refused) throw capReached();
  return listStores(adminClient(), userId);
}

/** One order or suggestion edit. `suggest` never touches the person's own order. */
export async function patchStore(userId: string, body: z.infer<typeof PatchStore>): Promise<SavedStore> {
  const admin = adminClient();
  switch (body.op) {
    case "suggest": {
      const result = await admin.from("user_stores")
        // The database stamps `suggested_at` (user_stores_touch): this value only marks it as new.
        .update({ suggested_order: body.order, suggested_at: new Date().toISOString() })
        .eq("user_id", userId).eq("place_id", body.placeId).select(COLUMNS).maybeSingle();
      if (result.error) unavailable(result.error);
      if (!result.data) throw absent();
      return store(result.data as Row);
    }
    case "set_order": {
      const result = await admin.from("user_stores").update({ aisle_order: body.order })
        .eq("user_id", userId).eq("place_id", body.placeId).eq("rev", body.rev)
        .select(COLUMNS).maybeSingle();
      if (result.error) unavailable(result.error);
      if (result.data) return store(result.data as Row);
      if (!(await readOne(userId, body.placeId))) throw absent();
      throw new HttpError(409, "stale_store", "This store changed on another device. Reload and try again.");
    }
    case "accept_suggestion":
    case "dismiss_suggestion": {
      const current = await readOne(userId, body.placeId);
      if (!current) throw absent();
      const stale = () => new HttpError(409, "stale_suggestion", "That suggestion is no longer current.");
      if (current.suggested_at === null) throw stale();
      const next = body.op === "accept_suggestion"
        ? { aisle_order: current.suggested_order, suggested_order: null, suggested_at: null }
        : { suggested_order: null, suggested_at: null };
      // The database compares the shown stamp at full precision, so only the suggestion the person
      // was shown (and a newer one never) is accepted or cleared.
      const result = await admin.from("user_stores").update(next)
        .eq("user_id", userId).eq("place_id", body.placeId).eq("suggested_at", body.suggestedAt)
        .select(COLUMNS).maybeSingle();
      if (result.error) unavailable(result.error);
      if (!result.data) throw stale();
      return store(result.data as Row);
    }
  }
}
