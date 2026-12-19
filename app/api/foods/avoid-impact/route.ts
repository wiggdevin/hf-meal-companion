import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { sameBaseName } from "@/lib/foods/base-name";
import { matchesRule, mayHaveSubingredients, type CustomRule } from "@/lib/policy/custom-rules";
import { avoidFoodDbIds } from "@/lib/recipe-catalog/avoid-food-db";
import { HttpError, requireUser } from "@/lib/server/auth";
import { readJson } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { requestIp } from "@/lib/server/request-ip";
import { noStoreJson, runRoute } from "@/app/api/_api-route-a";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Query = z.object({ q: z.string().trim().min(2).max(80), kind: z.enum(["ingredient", "cuisine"]) }).strict();
const Batch = z.object({
  foods: z.array(z.object({
    id: z.string().min(1).max(128),
    name: z.string().trim().min(2).max(80),
    catalogFoodId: z.number().int().positive().optional().nullable(),
  }).strict()).max(100),
}).strict();

type RuleQuery = z.infer<typeof Query> & { catalogFoodId?: number };
type Ingredient = { name?: unknown; foodRefId?: unknown; foodDbId?: unknown };
type RefRow = { id: string; catalog_food_id: number | null; user_food_id: string | null };
type EatenMap = Record<string, { eaten_at?: string; consumed?: unknown }> | null | undefined;
type Override = {
  title?: string; components?: Ingredient[]; followPlan?: boolean; removed?: boolean; cleared?: boolean;
};
type Instance = { date: string; slot: string; title: string; source: "recipe" | "edited"; matched: string; recipeId?: string };
type Impact = { instances: Instance[]; count: number; complete: boolean; scope: string; checkedFrom: string };

const isEaten = (eaten: EatenMap, slot: string) => Boolean(eaten?.[slot]?.eaten_at || eaten?.[slot]?.consumed);
const refIdsOf = (items: unknown): string[] => Array.isArray(items)
  ? items.map((i) => typeof i?.foodRefId === "string" ? i.foodRefId : null).filter((id): id is string => id !== null)
  : [];

function todayInZone(zone: string | null): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit",
    }).formatToParts(new Date());
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch { return new Date().toISOString().slice(0, 10); }
}

async function loadInChunks<T extends { id: string }>(
  ids: string[],
  label: string,
  fetchPage: (slice: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<Map<string, T>> {
  const out = new Map<string, T>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await fetchPage(ids.slice(i, i + 100));
    if (error) throw new HttpError(503, "impact_unavailable", `Could not check ${label}.`);
    for (const row of data ?? []) out.set(row.id, row);
  }
  return out;
}

function matchIngredient(
  items: readonly Ingredient[], query: RuleQuery, rule: CustomRule, dbIds: Set<string>,
  refs: Map<string, RefRow>, userNames: Map<string, string>, isOverride: boolean,
): { matched: string | undefined; opaque: boolean } {
  let opaque = false;
  const matched = items.map((item) => {
    const name = typeof item?.name === "string" ? item.name : "";
    const refId = typeof item?.foodRefId === "string" ? item.foodRefId : null;
    const dbId = typeof item?.foodDbId === "string" ? item.foodDbId : null;
    const ref = refId ? refs.get(refId) : null;
    const ownerName = ref?.user_food_id ? userNames.get(ref.user_food_id) : null;
    if ((!name && !refId && !dbId) || (refId && !ref) || (!isOverride && ref?.user_food_id && !ownerName)) opaque = true;
    const hit = Boolean(
      (name && (sameBaseName(name, query.q) || matchesRule(name, rule)))
      || (ownerName && (sameBaseName(ownerName, query.q) || matchesRule(ownerName, rule)))
      || (dbId && dbIds.has(dbId))
      || (query.catalogFoodId && ref?.catalog_food_id === query.catalogFoodId),
    );
    const maybeSub = isOverride
      ? Boolean(refId || dbId || mayHaveSubingredients(name))
      : mayHaveSubingredients(name || ownerName || "");
    if (!hit && maybeSub) opaque = true;
    return hit ? name || ownerName || query.q : "";
  }).find(Boolean);
  if (isOverride && !matched && items.some((i) => mayHaveSubingredients(typeof i.name === "string" ? i.name : ""))) {
    opaque = true;
  }
  return { matched, opaque };
}

async function scan(client: SupabaseClient, userId: string, queries: readonly RuleQuery[]): Promise<Impact[]> {
  const settings = await client.from("user_settings").select("time_zone").eq("user_id", userId).maybeSingle();
  if (settings.error) throw new HttpError(503, "impact_unavailable", "Could not check future meals.");
  const today = todayInZone(settings.data?.time_zone ?? null);
  const [selections, days] = await Promise.all([
    client.from("recipe_plan_selections")
      .select("local_date,slot_id,recipe_id,recipe_name,recipe_revision_id,ingredient_snapshot")
      .eq("user_id", userId).is("superseded_at", null).gte("local_date", today).order("local_date").limit(501),
    client.from("plan_days").select("local_date,item_overrides,swaps,eaten_slots")
      .eq("user_id", userId).gte("local_date", today).order("local_date").limit(501),
  ]);
  if (selections.error || days.error) throw new HttpError(503, "impact_unavailable", "Could not check future meals.");
  const rows = selections.data ?? [];
  const dayRows = days.data ?? [];
  const revisions = queries.some((q) => q.kind === "cuisine") ? [...new Set(rows.map((r) => r.recipe_revision_id))] : [];
  const cuisines = revisions.length
    ? await client.from("recipe_catalog_revisions").select("id,cuisine").in("id", revisions)
    : { data: [], error: null };
  if (cuisines.error) throw new HttpError(503, "impact_unavailable", "Could not check recipe cuisines.");
  const cuisineById = new Map((cuisines.data ?? []).map((r) => [r.id, r.cuisine ?? ""]));
  const dayByDate = new Map(dayRows.map((r) => [r.local_date, r]));
  const allRefs = [...new Set([
    ...rows.flatMap((r) => refIdsOf(r.ingredient_snapshot)),
    ...dayRows.flatMap((d) => Object.values((d.item_overrides ?? {}) as Record<string, Override>)
      .flatMap((o) => refIdsOf(o?.components))),
  ])];
  const refs = await loadInChunks<RefRow>(allRefs.slice(0, 500), "food identities", (slice) =>
    client.from("food_refs").select("id,catalog_food_id,user_food_id").in("id", slice));
  const userIds = [...new Set([...refs.values()].map((r) => r.user_food_id).filter((id): id is string => id !== null))];
  const userRows = await loadInChunks<{ id: string; name: string }>(userIds, "account food names", (slice) =>
    client.from("user_foods").select("id,name").eq("user_id", userId).in("id", slice));
  const userNames = new Map([...userRows].map(([id, row]) => [id, row.name]));

  return queries.map((query): Impact => {
    const rule: CustomRule = { id: "impact", kind: query.kind, text: query.q };
    const dbIds = query.kind === "ingredient" ? new Set(avoidFoodDbIds([query.q])) : new Set<string>();
    const instances: Instance[] = [];
    const seen = new Set<string>();
    let opaque = allRefs.length > 500;
    for (const row of rows) {
      const day = dayByDate.get(row.local_date);
      if (isEaten(day?.eaten_slots as EatenMap, row.slot_id)) continue;
      const overrides = (day?.item_overrides ?? {}) as Record<string, Override>;
      if (overrides[row.slot_id] && !overrides[row.slot_id].followPlan) continue;
      if ((day?.swaps as Record<string, unknown> | null)?.[row.slot_id]) { opaque = true; continue; }
      let matched: string | undefined;
      if (query.kind === "cuisine") {
        const cuisine = cuisineById.get(row.recipe_revision_id) ?? "";
        if (!cuisine) opaque = true;
        matched = matchesRule(cuisine, rule) ? cuisine : "";
      } else {
        const list = Array.isArray(row.ingredient_snapshot) ? row.ingredient_snapshot : [];
        if (!list.length) opaque = true;
        const hit = matchIngredient(list, query, rule, dbIds, refs, userNames, false);
        matched = hit.matched;
        opaque ||= hit.opaque;
      }
      if (!matched) continue;
      seen.add(`${row.local_date}:${row.slot_id}`);
      instances.push({
        date: row.local_date, slot: row.slot_id, title: row.recipe_name,
        source: "recipe", matched, recipeId: row.recipe_id,
      });
    }
    for (const day of dayRows) {
      const eaten = day.eaten_slots as EatenMap;
      const overrides = (day.item_overrides ?? {}) as Record<string, Override>;
      for (const [slot, ov] of Object.entries(overrides)) {
        if (isEaten(eaten, slot) || ov.followPlan || ov.removed || ov.cleared || seen.has(`${day.local_date}:${slot}`)) continue;
        if (query.kind === "cuisine") { opaque = true; continue; }
        const list = Array.isArray(ov.components) ? ov.components : [];
        if (!list.length) opaque = true;
        const hit = matchIngredient(list, query, rule, dbIds, refs, userNames, true);
        opaque ||= hit.opaque;
        if (hit.matched) {
          instances.push({
            date: day.local_date, slot, title: ov.title ?? "Edited meal", source: "edited", matched: hit.matched,
          });
        }
      }
      for (const slot of Object.keys((day.swaps ?? {}) as object)) {
        if (!isEaten(eaten, slot) && !overrides[slot]?.removed && !overrides[slot]?.cleared) opaque = true;
      }
    }
    instances.sort((a, b) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot));
    return {
      instances, count: instances.length, complete: rows.length <= 500 && dayRows.length <= 500 && !opaque,
      scope: "saved future meals", checkedFrom: today,
    };
  });
}

async function authorized(req: Request) {
  await enforceRateLimit(`avoid-impact:pre:ip:${requestIp(req)}`, 120, 60);
  const { client, userId } = await requireUser(req);
  await enforceRateLimit(`avoid-impact:${userId}`, 30, 60);
  return { client, userId };
}

export async function GET(req: Request): Promise<Response> {
  return runRoute(async () => {
    const { client, userId } = await authorized(req);
    const parsed = Query.extend({ catalogFoodId: z.coerce.number().int().positive().optional() })
      .safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!parsed.success) throw new HttpError(400, "bad_request", "Enter an ingredient or cuisine.");
    return noStoreJson((await scan(client, userId, [parsed.data]))[0]);
  });
}

export async function POST(req: Request): Promise<Response> {
  return runRoute(async () => {
    const { client, userId } = await authorized(req);
    const body = await readJson(req, Batch, 20_000);
    const impacts = await scan(client, userId, body.foods.map((f) => ({
      kind: "ingredient", q: f.name, catalogFoodId: f.catalogFoodId ?? undefined,
    })));
    return noStoreJson({
      byId: Object.fromEntries(body.foods.map((f, i) => [f.id, { count: impacts[i].count, complete: impacts[i].complete }])),
    });
  });
}
