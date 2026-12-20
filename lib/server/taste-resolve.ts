import type { SupabaseClient } from "@supabase/supabase-js";
import { dbFood } from "@/lib/food-db";
import { parseFoodKey } from "@/lib/meals/food-key";
import { exactName, identityOf, universeById, type TasteIdentity } from "@/lib/meals/taste-identity";
import { readByIdBatches } from "@/lib/server/date-chunks";
import { loadCatalogNames, loadOwnFoods, loadRefs, select, type OwnFoodRow, type RefRow } from "@/lib/server/taste-shared";

type CatalogRow = { id: number; source: string; source_id: string };
export type RowResolution =
  | { kind: "resolved"; identity: TasteIdentity; refIds: string[]; mixed: boolean; catalogId: number | null; name: string | null }
  | { kind: "ref_free"; identity: TasteIdentity; refIds: []; name: string | null }
  | { kind: "unreadable" };
export type RawRow =
  | { source: "log"; row: { food_ref_id?: unknown } }
  | { source: "recipe" | "shopping" | "mixed_input" | "tick"; row: Record<string, unknown> };

const UNREADABLE: RowResolution = { kind: "unreadable" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRowId = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
const own = (row: object, field: string) => Object.prototype.hasOwnProperty.call(row, field);
const refFree = (identity: TasteIdentity | null, name: string | null): RowResolution =>
  identity ? { kind: "ref_free", identity, refIds: [], name } : UNREADABLE;

/** Batched loader resolving taste-history rows without falling back past authoritative refs/keys. */
export class Resolver {
  private refs = new Map<string, RefRow>();
  private ownFoods = new Map<string, OwnFoodRow>();
  private catalog = new Map<number, CatalogRow>();
  private names = new Map<number, string>();
  private refByOwnFood = new Map<string, string>();
  private refByCatalog = new Map<number, string>();
  private ownByCatalog = new Map<number, string[]>();
  private keyed = new Set<number>();
  favoredByName = new Map<string, RowResolution & { kind: "resolved" }>();
  constructor(private client: SupabaseClient, private userId: string) {}
  private async addRefs(col: "id" | "user_food_id" | "catalog_food_id", ids: (string | number)[]) {
    for (const ref of await loadRefs(this.client, col, ids)) {
      this.refs.set(ref.id, ref);
      if (ref.kind === "user" && ref.user_food_id) this.refByOwnFood.set(ref.user_food_id, ref.id);
      if (ref.kind === "catalog" && ref.catalog_food_id !== null) this.refByCatalog.set(Number(ref.catalog_food_id), ref.id);
    }
  }
  private async addOwnFoods(col: "id" | "catalog_food_id", ids: (string | number)[]) {
    const rows = await loadOwnFoods(this.client, this.userId, col, ids);
    for (const food of rows) this.ownFoods.set(food.id, food);
    return rows;
  }
  async load(refIds: unknown[], ownFoodIds: unknown[], catalogIds: number[]): Promise<void> {
    const keyedCatalog = [...new Set(catalogIds)].filter((id) => !this.keyed.has(id));
    keyedCatalog.forEach((id) => this.keyed.add(id));
    await this.addRefs("id", [...new Set(refIds.filter(isRowId))].filter((id) => !this.refs.has(id)));
    for (const food of await this.addOwnFoods("catalog_food_id", keyedCatalog)) {
      if (food.catalog_food_id === null) continue;
      const id = Number(food.catalog_food_id);
      this.ownByCatalog.set(id, [...(this.ownByCatalog.get(id) ?? []), food.id]);
    }
    const wanted = [...ownFoodIds.filter(isRowId), ...[...this.refs.values()].flatMap((r) => r.user_food_id ?? [])];
    await this.addOwnFoods("id", [...new Set(wanted)].filter((id) => !this.ownFoods.has(id)));
    await this.addRefs("user_food_id", [...this.ownFoods.keys()].filter((id) => !this.refByOwnFood.has(id)));
    const catalog = [...new Set([...keyedCatalog, ...[...this.refs.values()].flatMap((r) => r.catalog_food_id ?? []),
      ...[...this.ownFoods.values()].flatMap((f) => f.catalog_food_id ?? [])].map(Number))];
    await this.addRefs("catalog_food_id", catalog.filter((id) => !this.refByCatalog.has(id)));
    const unread = catalog.filter((id) => !this.catalog.has(id));
    for (const r of await readByIdBatches(unread, (b) => select<CatalogRow>(
      this.client.from("catalog_foods").select("id,source,source_id").in("id", b)))) this.catalog.set(Number(r.id), r);
    for (const r of await loadCatalogNames(this.client, unread)) this.names.set(Number(r.catalog_food_id), r.description);
  }
  private catalogFood(id: number, ownName?: string): RowResolution {
    const row = this.catalog.get(id), ref = this.refByCatalog.get(id);
    if (!row || !ref) return UNREADABLE;
    const name = ownName ?? this.names.get(id) ?? null;
    const srCode = row.source === "fdc_sr_legacy" && /^\d+$/.test(row.source_id) ? Number(row.source_id) : null;
    const identity = identityOf({ srCode, name }) ?? identityOf({ name: this.names.get(id) });
    return identity ? { kind: "resolved", identity, refIds: [ref], mixed: row.source === "fdc_fndds", catalogId: id, name } : UNREADABLE;
  }
  ownFood(id: unknown): RowResolution {
    const food = isRowId(id) ? this.ownFoods.get(id) : undefined;
    const ref = food ? this.refByOwnFood.get(food.id) : undefined;
    if (!food || !ref) return UNREADABLE;
    if (food.catalog_food_id === null) {
      const identity = identityOf({ name: food.name });
      return identity ? { kind: "resolved", identity, refIds: [ref], mixed: false, catalogId: null, name: food.name } : UNREADABLE;
    }
    const via = this.catalogFood(Number(food.catalog_food_id), food.name);
    return via.kind === "resolved" ? { ...via, refIds: [ref, ...via.refIds], name: food.name } : UNREADABLE;
  }
  catalogKey(id: number): RowResolution {
    const hit = this.catalogFood(id);
    if (hit.kind !== "resolved") return UNREADABLE;
    const made = (this.ownByCatalog.get(id) ?? []).map((f) => this.refByOwnFood.get(f));
    return made.some((r) => r === undefined) ? UNREADABLE : { ...hit, refIds: [...new Set([...hit.refIds, ...(made as string[])])] };
  }
  ref(id: unknown): RowResolution {
    const ref = isRowId(id) ? this.refs.get(id) : undefined;
    if (!ref) return UNREADABLE;
    if (ref.kind === "user") return ref.user_food_id ? this.ownFood(ref.user_food_id) : UNREADABLE;
    if (ref.kind === "catalog" && ref.catalog_food_id !== null) {
      const hit = this.catalogFood(Number(ref.catalog_food_id));
      return hit.kind === "resolved" && hit.refIds[0] === ref.id ? hit : UNREADABLE;
    }
    return UNREADABLE;
  }
}

/** Authoritative resolution boundary: malformed/missing/foreign supplied refs or keys never fall back. */
export function resolveRowIdentity(raw: RawRow, resolver: Resolver): RowResolution {
  if (raw.source === "log") return resolver.ref(raw.row.food_ref_id);
  const row = raw.row;
  const present = (field: string) => own(row, field) && row[field] !== null && row[field] !== undefined;
  const byName = () => refFree(typeof row.name === "string" ? identityOf({ name: row.name }) : null,
    typeof row.name === "string" ? row.name : null);
  const bundled = (id: unknown) => {
    if (typeof id !== "string") return UNREADABLE;
    const b = dbFood(id);
    return refFree(universeById(id) ?? (b ? identityOf({ foodDbId: id, name: b.name }) : null), b?.name ?? null);
  };
  if (raw.source === "tick") {
    if (row.foodKeyInvalid === true) return UNREADABLE;
    // Presence of `foodKey` (even null) is authoritative; only key-less ticks fall back to name matching.
    if (own(row, "foodKey")) {
      const key = parseFoodKey(row.foodKey);
      if (!key) return UNREADABLE;
      return key.kind === "catalog" ? resolver.catalogKey(key.catalogFoodId) : isRowId(key.id) ? resolver.ownFood(key.id) : bundled(key.id);
    }
    return (typeof row.name === "string" ? resolver.favoredByName.get(exactName(row.name)) : undefined) ?? byName();
  }
  if (present("foodRefId")) return resolver.ref(row.foodRefId);
  if (present("catalogFoodId")) {
    const id = row.catalogFoodId;
    return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? resolver.catalogKey(id) : UNREADABLE;
  }
  if (present("foodDbId")) return bundled(row.foodDbId);
  return raw.source === "mixed_input" ? UNREADABLE : byName();
}
