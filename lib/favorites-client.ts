/** Client favorites CRUD with a client-only name index for starred foods. */
import { accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { nextSort, type FavoriteKind, type FavoriteRow } from "@/lib/favorites";
import { getRevision } from "@/lib/db/catalog-cache";
import { favoritesTx } from "@/lib/favorites-tx";
import { cachedFoodRef, rememberFoodRef } from "@/lib/log-client";
import { allRows, getMeta, getRow, putMeta } from "@/lib/sync/idb";
import type { Entity } from "@/lib/sync/types";
export type FavoriteMeta = { name?: string; catalogFoodId?: number | null; revisionId?: number | null };
type NameIndex = Record<string, FavoriteMeta>;
const NAME_INDEX_KEY = "favorite_names";
/** A starred food whose name this phone does not know: names are kept on the phone that made the star. */
export const UNNAMED_FAVORITE = "Saved food";
const ENTITY: Record<FavoriteKind, Entity> = { food: "favorites_foods", recipe: "favorites_recipes", meal: "favorites_meals" };
const KEY_COLUMN: Record<FavoriteKind, string> = { food: "food_ref_id", recipe: "recipe_id", meal: "id" };
const readIndex = async (h: AccountHandle): Promise<NameIndex> => (await getMeta<NameIndex>(h, NAME_INDEX_KEY)) ?? {};
const writeIndex = async (h: AccountHandle, key: string, meta: FavoriteMeta) => {
  const index = await readIndex(h);
  await putMeta(h, NAME_INDEX_KEY, { ...index, [key]: { ...index[key], ...meta } });
};
export const toggleFavorite = (kind: FavoriteKind, id: string, sort?: number, meta?: FavoriteMeta): Promise<boolean> =>
  toggleAs(accountHandle(), kind, id, sort, meta);
export async function setFavorite(
  kind: FavoriteKind, id: string, on: boolean, meta?: FavoriteMeta, h: AccountHandle = accountHandle(),
  tappedAt: string = new Date().toISOString(),
): Promise<boolean> {
  assertCurrent(h);
  const row = (await getRow(h, ENTITY[kind], id)) as Record<string, unknown> | undefined;
  if (Boolean(row && !row.deleted_at) !== on) return toggleAs(h, kind, id, undefined, meta, tappedAt, on);
  if (on && meta) await writeIndex(h, `${kind}:${id}`, meta);
  return on;
}
async function toggleAs(
  h: AccountHandle, kind: FavoriteKind, id: string, sort?: number, meta?: FavoriteMeta, tappedAt?: string, want?: boolean,
): Promise<boolean> {
  const entity = ENTITY[kind];
  const now = new Date().toISOString();
  if (meta) await writeIndex(h, `${kind}:${id}`, meta);
  // When this tap happened. The server ignores a food star or unstar older than one it already holds.
  const tap: { tap_at?: string } = kind === "food" ? { tap_at: tappedAt ?? now } : {};
  return favoritesTx(h, entity, async (tx) => {
    const row = await tx.get(id);
    // A sync can change the row between the caller's read and this one: never flip away from what was asked.
    if (want !== undefined && Boolean(row && !row.deleted_at) === want) return want;
    if (row) {
      const deleting = !row.deleted_at;
      await tx.put(id, { ...row, deleted_at: deleting ? now : null });
      await tx.enqueue({
        op_id: crypto.randomUUID(), entity, entity_id: id, kind: deleting ? "delete" : "restore",
        base_rev: typeof row.rev === "number" ? row.rev : null, payload: tap, client_ts: now,
      });
      return !deleting;
    }
    if (kind === "meal") throw new Error("favorites_meals: a saved meal is starred, not created, by toggleFavorite");
    const payload = { [KEY_COLUMN[kind]]: id, sort: sort ?? nextSort((await tx.getAll()).map((r) => ({ sort: Number(r.sort ?? 0) }))) };
    await tx.put(id, { ...payload, rev: 1, deleted_at: null, updated_at: now });
    await tx.enqueue({ op_id: crypto.randomUUID(), entity, entity_id: id, kind: "create", base_rev: null, payload: { ...payload, ...tap }, client_ts: now });
    return true;
  });
}
/** A scanned food's star is filed under its catalog reference, so a food that was only scanned can be logged offline. */
export async function rememberStarredRef(fav: FavoriteRow, h: AccountHandle = accountHandle()): Promise<void> {
  const key = `catalog:${fav.catalogFoodId}`;
  if (fav.kind !== "food" || fav.catalogFoodId == null || fav.revisionId == null || cachedFoodRef(key, h)) return;
  // A star from My Foods is filed under the person's own food reference. Only the saved scan proves a catalog one.
  if ((await getRevision(fav.revisionId, h))?.food_ref_id !== fav.id) return;
  // A row drawn for another account is not in this one.
  const row = (await getRow(h, ENTITY.food, fav.id)) as Record<string, unknown> | undefined;
  if (row && !row.deleted_at) rememberFoodRef(key, fav.id, h);
}
export async function listFavorites(): Promise<FavoriteRow[]> {
  const h = accountHandle();
  const index = await readIndex(h);
  const out: FavoriteRow[] = [];
  for (const kind of ["food", "recipe", "meal"] as FavoriteKind[]) {
    for (const row of (await allRows(h, ENTITY[kind])) as Record<string, unknown>[]) {
      if (row.deleted_at) continue;
      const id = String(row[KEY_COLUMN[kind]]);
      const meta = index[`${kind}:${id}`] ?? {};
      const owner = kind === "recipe" ? await getRow(h, "recipes", id) : kind === "meal" ? row : undefined;
      if (kind === "recipe" && (!owner || owner.deleted_at)) continue;
      out.push({
        kind, id, sort: Number(row.sort ?? 0),
        name: (owner?.name as string | undefined) ?? meta.name ?? UNNAMED_FAVORITE,
        foodRefId: kind === "food" ? id : undefined,
        catalogFoodId: meta.catalogFoodId ?? null, revisionId: meta.revisionId ?? null,
      });
    }
  }
  return out.sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id));
}
