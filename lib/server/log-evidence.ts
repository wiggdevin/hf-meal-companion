/** Batched RLS policy-evidence reads for log commits; null allergenTags means no evidence (not []). */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LogItemInput } from "@/lib/log/contract";
import type { PolicyEvidence } from "@/lib/policy/constraints";
import { avoidMarkedRefs, refIdsByCatalogFood } from "@/lib/server/catalog";
import { labelPolicyEvidence, LABEL_FOOD_PLACEHOLDER_REF, type LabelFoodInput } from "@/lib/server/log-label-food";
import { pushMap, queryRows } from "@/lib/server/log-shared";
import { fetchAllChunked } from "@/lib/server/paged-read";

type RefRow = { kind: string; user_food_id: string | null; catalog_food_id: number | null };
type UserFoodRow = { id: string; name: string | null; brand: string | null; kind: string | null;
  ingredients_text: string | null; allergen_tags: string[] | null };

async function allergenTagsByRevision(client: SupabaseClient, revisionIds: number[]): Promise<Map<number, string[]>> {
  const byRevision = new Map<number, string[]>();
  if (!revisionIds.length) return byRevision;
  const rows = await fetchAllChunked<number, { food_revision_id: number; allergen_tags: string[] | null }>(revisionIds, (batch, from, to) =>
    client.from("catalog_ingredients").select("food_revision_id, allergen_tags").in("food_revision_id", batch)
      .order("food_revision_id").order("seq").range(from, to));
  for (const row of rows) pushMap(byRevision, row.food_revision_id, ...(row.allergen_tags ?? []));
  return byRevision;
}
/** Active revisions for unpinned catalog items so dropping food_revision_id cannot bypass policy. */
export async function activeRevisionsByFood(client: SupabaseClient, catalogFoodIds: number[]): Promise<Map<number, number[]>> {
  const byFood = new Map<number, number[]>();
  if (!catalogFoodIds.length) return byFood;
  const rows = await fetchAllChunked<number, { id: number; catalog_food_id: number }>(catalogFoodIds, (ids, from, to) =>
    client.from("catalog_food_revisions").select("id, catalog_food_id").eq("is_active", true).in("catalog_food_id", ids)
      .order("id").range(from, to));
  for (const row of rows) pushMap(byFood, row.catalog_food_id, row.id);
  return byFood;
}
export async function evidenceForItems(
  client: SupabaseClient, items: LogItemInput[], label: LabelFoodInput | null, avoidRefIds: readonly string[] = [],
): Promise<(PolicyEvidence & { avoidUnread?: true })[]> {
  const real = items.filter((i) => i.food_ref_id !== LABEL_FOOD_PLACEHOLDER_REF);
  const pinned = [...new Set(real.filter((i) => i.food_revision_id != null).map((i) => i.food_revision_id as number))];
  const realRefIds = [...new Set(real.map((i) => i.food_ref_id))];
  const unpinnedIds = new Set(real.filter((i) => i.food_revision_id == null).map((i) => i.food_ref_id));
  const pinnedOnly = new Set(realRefIds.filter((id) => !unpinnedIds.has(id)));
  const readRefs = async (ids: Set<string>) => ids.size
    ? queryRows<{ id: string } & RefRow>(client.from("food_refs").select("id, kind, user_food_id, catalog_food_id").in("id", [...ids])) : [];
  // A pinned item has its tags without its ref. A failed read there only leaves the mapped marks unread, so a saved draft still replays.
  const [unpinnedRows, pinnedRows] = await Promise.all([readRefs(unpinnedIds), readRefs(pinnedOnly).catch(() => null)]);
  const refs = new Map([...unpinnedRows, ...(pinnedRows ?? [])]
    .map((r) => [r.id, { kind: r.kind, user_food_id: r.user_food_id, catalog_food_id: r.catalog_food_id }]));
  const refRows = [...refs.values()];
  const catalogIdsOf = (rows: (RefRow | undefined)[]) => [...new Set(
    rows.flatMap((r) => r?.kind === "catalog" && r.catalog_food_id != null ? [r.catalog_food_id] : []))];
  const unpinnedRefs = [...unpinnedIds].map((id) => refs.get(id));
  const [activeByFood, mapped] = await Promise.all([
    activeRevisionsByFood(client, catalogIdsOf(unpinnedRefs)),
    // An Avoid mark on an own food mapped to the same catalog food counts for the catalog item too.
    refIdsByCatalogFood(client, catalogIdsOf(refRows)),
  ]);
  const userFoodIds = [...new Set(unpinnedRefs.flatMap((r) => r?.kind === "user" && r.user_food_id != null ? [r.user_food_id] : []))];
  const otherRefIds = [...new Set([...mapped.byFood.values()].flat())].filter((id) => !realRefIds.includes(id));
  const [tagsByRevision, userRows, prefRows, otherMarks] = await Promise.all([
    allergenTagsByRevision(client, [...new Set([...pinned, ...[...activeByFood.values()].flat()])]),
    userFoodIds.length ? queryRows<UserFoodRow>(client.from("user_foods")
      .select("id, name, brand, kind, ingredients_text, allergen_tags").in("id", userFoodIds)) : Promise.resolve([]),
    realRefIds.length ? queryRows<{ food_ref_id: string; status: "eats" | "avoid" }>(
      client.from("user_food_prefs").select("food_ref_id, status").in("food_ref_id", realRefIds)) : Promise.resolve([]),
    // A failure here only leaves the mapped marks unread; the rest of the evidence still counts.
    avoidMarkedRefs(client, otherRefIds).catch(() => null),
  ]);
  const byUserFood = new Map(userRows.map((r) => [r.id, { allergenTags: r.allergen_tags ?? [], foodName: r.name ?? null,
    ingredientsText: r.ingredients_text ?? null, ingredientsTextIsLabel: r.kind === "label_scan", foodBrand: r.brand ?? null }]));
  const prefs = new Map(prefRows.map((r) => [r.food_ref_id, r.status]));
  const fromLabel = label ? labelPolicyEvidence(label) : { allergenTags: null };
  const tagsForRef = (ref?: RefRow): string[] | null => {
    if (ref?.kind === "user" && ref.user_food_id) return byUserFood.get(ref.user_food_id)?.allergenTags ?? null;
    if (ref?.kind !== "catalog" || ref.catalog_food_id == null) return null;
    const found = (activeByFood.get(ref.catalog_food_id) ?? []).map((id) => tagsByRevision.get(id)).filter((t): t is string[] => t !== undefined);
    return found.length ? [...new Set(found.flat())] : null;
  };
  return items.map((item) => {
    const pref = prefs.get(item.food_ref_id) ?? null;
    const ref = refs.get(item.food_ref_id);
    const catalogFoodId = ref?.kind === "catalog" ? ref.catalog_food_id : null;
    const onAvoidList = pref === "avoid" || (catalogFoodId != null
      && (mapped.byFood.get(catalogFoodId) ?? []).some((id) => avoidRefIds.includes(id) || prefs.get(id) === "avoid" || otherMarks?.has(id)));
    const base = { foodRefId: item.food_ref_id, category: null, onEatsList: pref === "eats" && !onAvoidList, onAvoidList,
      ...((pinnedRows === null && pinnedOnly.has(item.food_ref_id)) || ((mapped.failed || !otherMarks) && catalogFoodId != null)
        ? { avoidUnread: true as const } : {}) };
    if (item.food_ref_id === LABEL_FOOD_PLACEHOLDER_REF) return { ...base, ...fromLabel };
    if (item.food_revision_id != null) return { ...base, allergenTags: tagsByRevision.get(item.food_revision_id) ?? null };
    const own = ref?.kind === "user" && ref.user_food_id ? byUserFood.get(ref.user_food_id) : undefined;
    // Packaged follows label_scan status regardless of whether brand is blank.
    return { ...base, allergenTags: tagsForRef(ref), ...(own ? { ...own, packaged: own.ingredientsTextIsLabel } : {}) };
  });
}
