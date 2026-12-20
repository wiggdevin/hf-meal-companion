/** Saved stores and walk orders; writes run on service role under the session user id (12-store cap is a DB trigger). */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { AISLES, type Aisle } from "@/lib/foods/aisle";
import { adminClient } from "@/lib/server/admin";
import { HttpError } from "@/lib/server/auth";
import { fetchAllRows } from "@/lib/server/paged-read";
import { dbResult, unavailable } from "@/lib/server/plan-shopping-shared";
import { MAX_SAVED_STORES, STORE_ID_MAX, STORE_NAME_MAX, validOrder, type SavedStore } from "@/lib/shopping/saved-stores";

const COLUMNS = "place_id,name,lat,lon,aisle_order,suggested_order,suggested_at,rev";
type Row = {
  place_id: string; name: string; lat: number | null; lon: number | null;
  aisle_order: Aisle[] | null; suggested_order: Aisle[] | null; suggested_at: string | null; rev: number;
};
const placeId = z.string().min(1).max(STORE_ID_MAX);
const name = z.string().trim().min(1).max(STORE_NAME_MAX);
const order = z.array(z.enum(AISLES.map((row) => row.id) as [Aisle, ...Aisle[]])).refine(validOrder, "order must hold distinct section ids");
const suggestedAt = z.string().datetime({ offset: true });
export const PutStore = z.strictObject({
  placeId, name, lat: z.number().min(-90).max(90).optional(), lon: z.number().min(-180).max(180).optional(),
}).refine((b) => (b.lat === undefined) === (b.lon === undefined), "lat and lon go together");
export const DeleteStore = z.strictObject({ placeId });
export const PatchStore = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("suggest"), placeId, order }),
  z.strictObject({ op: z.literal("set_order"), placeId, order: order.nullable(), rev: z.number().int().min(1) }),
  z.strictObject({ op: z.literal("accept_suggestion"), placeId, suggestedAt }),
  z.strictObject({ op: z.literal("dismiss_suggestion"), placeId, suggestedAt }),
]);
export const ImportStores = z.strictObject({ stores: z.array(z.strictObject({ id: placeId.nullable(), name })).max(20) });

const fail = (e: unknown): never => unavailable("shopping_unavailable", "Shopping is unavailable. Try again shortly.", e);
const isCap = (error: { message?: string } | null) => error?.message === "user_stores_cap";
const capReached = () => new HttpError(409, "store_limit", `You can save up to ${MAX_SAVED_STORES} stores. Remove one to add another.`);
const absent = () => new HttpError(404, "store_not_found", "That store is not saved.");
const table = () => adminClient().from("user_stores");
const toStore = (r: Row): SavedStore => ({
  placeId: r.place_id, name: r.name, lat: r.lat, lon: r.lon,
  aisleOrder: r.aisle_order, suggestedOrder: r.suggested_order, suggestedAt: r.suggested_at, rev: r.rev,
});
const readOne = (userId: string, id: string) =>
  dbResult(table().select(COLUMNS).eq("user_id", userId).eq("place_id", id).maybeSingle(), fail) as Promise<Row | null>;

export async function listStores(client: SupabaseClient, userId: string): Promise<SavedStore[]> {
  try {
    const rows = await fetchAllRows<Row>((from, to) => client.from("user_stores").select(COLUMNS)
      .eq("user_id", userId).order("name").order("place_id").range(from, to));
    return rows.map(toStore);
  } catch (error) { return fail(error); }
}
export async function putStore(userId: string, body: z.infer<typeof PutStore>): Promise<SavedStore> {
  const fields = { name: body.name, lat: body.lat ?? null, lon: body.lon ?? null };
  if (!(await readOne(userId, body.placeId))) {
    const created = await table().insert({ user_id: userId, place_id: body.placeId, ...fields }).select(COLUMNS).single();
    if (!created.error) return toStore(created.data as Row);
    if (isCap(created.error)) throw capReached();
    if (created.error.code !== "23505") fail(created.error);
  }
  const data = await dbResult(table().update(fields).eq("user_id", userId).eq("place_id", body.placeId).select(COLUMNS).maybeSingle(), fail);
  if (!data) throw absent();
  return toStore(data as Row);
}
export async function deleteStore(userId: string, id: string): Promise<void> {
  await dbResult(table().delete().eq("user_id", userId).eq("place_id", id), fail);
}
/** Insert-only migration skipping existing rows and tombstones; 409 after saving allowed ones. */
export async function importStores(userId: string, body: z.infer<typeof ImportStores>): Promise<SavedStore[]> {
  const admin = adminClient();
  const ids = [...new Set(body.stores.flatMap((p) => (p.id === null ? [] : [p.id])))];
  const removed = new Set<string>(ids.length === 0 ? []
    : ((await dbResult(admin.from("user_store_tombstones").select("place_id")
      .eq("user_id", userId).in("place_id", ids), fail) ?? []) as { place_id: string }[]).map((r) => r.place_id));
  const seen = new Set<string>();
  let refused = false;
  for (const pick of body.stores) {
    if (pick.id === null || seen.has(pick.id) || removed.has(pick.id)) continue;
    seen.add(pick.id);
    const { error } = await table().upsert([{ user_id: userId, place_id: pick.id, name: pick.name }], { onConflict: "user_id,place_id", ignoreDuplicates: true });
    if (isCap(error)) { refused = true; continue; }
    if (error) fail(error);
  }
  if (refused) throw capReached();
  return listStores(adminClient(), userId);
}
export async function patchStore(userId: string, body: z.infer<typeof PatchStore>): Promise<SavedStore> {
  const update = (patch: Record<string, unknown>, extra?: [string, string | number]) => {
    const q = table().update(patch).eq("user_id", userId).eq("place_id", body.placeId);
    return dbResult((extra ? q.eq(extra[0], extra[1]) : q).select(COLUMNS).maybeSingle(), fail);
  };
  if (body.op === "suggest") {
    // Trigger stamps `suggested_at`; setting it here only marks the suggestion as new.
    const data = await update({ suggested_order: body.order, suggested_at: new Date().toISOString() });
    if (!data) throw absent();
    return toStore(data as Row);
  }
  if (body.op === "set_order") {
    const data = await update({ aisle_order: body.order }, ["rev", body.rev]);
    if (data) return toStore(data as Row);
    if (!(await readOne(userId, body.placeId))) throw absent();
    throw new HttpError(409, "stale_store", "This store changed on another device. Reload and try again.");
  }
  const current = await readOne(userId, body.placeId);
  if (!current) throw absent();
  const stale = () => new HttpError(409, "stale_suggestion", "That suggestion is no longer current.");
  if (current.suggested_at === null) throw stale();
  const next = body.op === "accept_suggestion"
    ? { aisle_order: current.suggested_order, suggested_order: null, suggested_at: null }
    : { suggested_order: null, suggested_at: null };
  // DB compares full timestamp precision so only the displayed suggestion matches.
  const data = await update(next, ["suggested_at", body.suggestedAt]);
  if (!data) throw stale();
  return toStore(data as Row);
}
