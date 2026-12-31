/** Browser side of food catalog search with bundled-DB offline fallback. */
import { rulesStand, savedPolicy, scanRulesStamp, type ScanRulesStamp } from "@/lib/barcode/client";
import { getRevision, updateRevision, type CachedRevision } from "@/lib/db/catalog-cache";
import { accountFetch, accountHandle, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { Food } from "@/lib/foods";
import { searchFoods as searchBundledFoods, type SearchHit } from "@/lib/food-db";
import type { Portion } from "@/lib/foods/portions";
import type { FoodDetail, FoodSearchHit } from "@/lib/server/catalog";
import { foodDiscoveryTerms, type PrepState } from "@/lib/search/query";
export const SEARCH_DEBOUNCE_MS = 200;
export const catalogSearchEnabled = (): boolean => process.env.NEXT_PUBLIC_CATALOG_SEARCH === "1";
export type SearchOptions = {
  brand?: string; prep?: PrepState; limit?: number; mine?: Record<string, Food>;
  signal?: AbortSignal; fetchImpl?: typeof fetch; account?: AccountHandle; discover?: boolean;
};
export type SearchResult =
  | { kind: "empty" }
  | { kind: "online"; hits: FoodSearchHit[]; queryClass: "branded" | "generic";
      autoResolve: { revisionId: number; score: number; margin: number } | null; catalogVersion: string }
  | { kind: "offline"; hits: SearchHit[]; reason: "no_catalog" | "network" | "no_match" };
export type CatalogRow = {
  key: string; catalogFoodId: number | null; revisionId: number | null; description: string; brand: string | null;
  sourceTile: "USDA" | "MINE" | "OFF"; qualityFlags: string[]; prefStatus: "eats" | "avoid" | null; score: number;
  offline: boolean; offPlan: string[]; unverified?: boolean; offlineFoodId?: string; offlineSource?: "db" | "mine"; kcalPer100g?: number | null;
  per100g?: { kcal: number | null; protein: number | null; carbs: number | null; fat: number | null } | null;
  portions?: Portion[]; defaultPortion?: Portion | null;
};
export type SearchController = { search(q: string, opts?: SearchOptions): Promise<SearchResult | null>; cancel(): void };
export type DetailResult = { kind: "ok"; detail: FoodDetail } | { kind: "cached"; revision: CachedRevision } | { kind: "blocked" } | { kind: "not_found" };
const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError";
const offline = (q: string, reason: "no_catalog" | "network" | "no_match", mine: Record<string, Food>): SearchResult =>
  ({ kind: "offline", reason, hits: searchBundledFoods(q, mine) });
export const offPlanFor = (item: { description?: string; brand?: string | null; policy?: { verdict: string; reason?: string } | null }): string[] => {
  const reason = item.policy?.verdict === "blocked" ? item.policy.reason : undefined;
  return reason ? [reason.replace(/^(?:allergen|category|facet):|^rule:(?:.*:|contains_)?/, "")] : [];
};
export const isUnverified = (item: { policy?: { verdict: string } | null }) => item.policy?.verdict === "unverified";
/** A food that the server allows now, under rules that still stand, is allowed: the row is the older answer. Otherwise the two were
 *  judged apart, so the stricter one counts. Without a signal the last scan speaks for the food.
 *  `stamp` was taken before the detail request: rules that arrived since leave both answers unchecked.
 *  `judged` is false for a star, which carries no verdict of its own. */
export function openedVerdict(
  row: { offPlan: string[]; unverified?: boolean }, result: Extract<DetailResult, { kind: "ok" | "cached" }>, stamp: ScanRulesStamp, judged = true,
): { offPlan: string[]; unverified: boolean } {
  if (result.kind === "ok" && result.detail.policy?.verdict === "allowed" && rulesStand(stamp)) return { offPlan: [], unverified: false };
  const opened = result.kind === "ok" ? result.detail : result.revision.policy ? { policy: savedPolicy(result.revision) } : {};
  const now = offPlanFor(opened);
  return { offPlan: now.length ? now : row.offPlan, unverified: !!row.unverified || isUnverified(opened) || !rulesStand(stamp) || (!judged && result.kind === "cached") };
}
const searchUrl = (q: string, opts: SearchOptions): string => {
  const params = new URLSearchParams({ q, limit: String(opts.limit ?? 25) });
  if (opts.brand) params.set("brand", opts.brand);
  if (opts.prep) params.set("prep", opts.prep);
  return `/api/foods/search?${params.toString()}`;
};
export async function searchFoods(q: string, opts: SearchOptions = {}): Promise<SearchResult> {
  const query = q.trim();
  if (!query) return { kind: "empty" };
  const h = opts.account ?? accountHandle(), mine = opts.mine ?? {};
  let res: Response;
  try {
    res = await accountFetch(h, searchUrl(query, opts), { signal: opts.signal, headers: { accept: "application/json" } },
      { budget: "search", fetchImpl: opts.fetchImpl });
  } catch (e) { rethrowAccountChanged(e); if (isAbort(e)) throw e; return offline(query, "network", mine); }
  if (res.status === 503) return offline(query, "no_catalog", mine);
  if (!res.ok) return offline(query, "network", mine);
  type Body = {
    hits: FoodSearchHit[]; queryClass: "branded" | "generic";
    autoResolve: { revisionId: number; score: number; margin: number } | null; catalogVersion: string;
  };
  let body: Body;
  try { body = await accountJson<Body>(h, res); }
  catch (e) { rethrowAccountChanged(e); return offline(query, "network", mine); }
  if (!body.hits?.length && searchBundledFoods(query, mine).length) return offline(query, "no_match", mine);
  return { kind: "online", hits: body.hits ?? [], queryClass: body.queryClass, autoResolve: body.autoResolve ?? null, catalogVersion: body.catalogVersion };
}
const uniqueBy = <T,>(rows: T[], key: (row: T) => string | number): T[] => {
  const seen = new Set<string | number>();
  return rows.filter((row) => { const k = key(row); if (seen.has(k)) return false; seen.add(k); return true; });
};
function mergeDiscovery(primary: SearchResult, extra: SearchResult[], limit: number): SearchResult {
  if (primary.kind === "empty") return primary;
  const online = extra.filter((r): r is Extract<SearchResult, { kind: "online" }> => r.kind === "online");
  const base = primary.kind === "online" ? primary : primary.reason === "no_match" ? online.find((r) => r.hits.length > 0) : undefined;
  if (base) {
    return { ...base, hits: uniqueBy([base, ...online].flatMap((r) => r.hits), (h) => h.revisionId).slice(0, limit), autoResolve: base === primary ? base.autoResolve : null };
  }
  if (primary.kind !== "offline") return primary;
  return { ...primary, hits: uniqueBy([primary, ...extra].flatMap((r) => (r.kind === "offline" ? r.hits : [])), (h) => `${h.source}:${h.id}`).slice(0, limit) };
}
export async function searchFoodDiscovery(q: string, opts: SearchOptions = {}): Promise<SearchResult> {
  const query = q.trim(), aliases = foodDiscoveryTerms(query).slice(1);
  if (!aliases.length) return searchFoods(query, opts);
  const [primary, ...rest] = await Promise.allSettled([query, ...aliases].map((term) => searchFoods(term, opts)));
  if (primary.status === "rejected") throw primary.reason;
  for (const r of rest) {
    if (r.status !== "rejected") continue;
    rethrowAccountChanged(r.reason);
    if (isAbort(r.reason)) throw r.reason;
  }
  return mergeDiscovery(primary.value, rest.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])), opts.limit ?? 25);
}
export function toRows(result: SearchResult): CatalogRow[] {
  if (result.kind === "empty") return [];
  if (result.kind === "offline") {
    return result.hits.map((h) => ({
      key: `offline:${h.source}:${h.id}`, catalogFoodId: null, revisionId: null, description: h.name, brand: null,
      sourceTile: h.source === "mine" ? "MINE" : "USDA", qualityFlags: [], prefStatus: null, score: h.score,
      offPlan: [], unverified: true, offline: true, offlineFoodId: h.id, offlineSource: h.source,
      ...(h.source === "mine" ? { kcalPer100g: null, per100g: null, portions: [], defaultPortion: null }
        : { kcalPer100g: h.kcalPer100g, per100g: h.per100g, portions: h.portions, defaultPortion: h.defaultPortion }),
    }));
  }
  return result.hits.map((h) => ({
    key: `catalog:${h.revisionId}`, catalogFoodId: h.catalogFoodId, revisionId: h.revisionId,
    description: h.description, brand: h.brand, sourceTile: h.source === "off" ? "OFF" : "USDA",
    qualityFlags: h.qualityFlags, prefStatus: h.prefStatus, score: h.score, offline: false,
    offPlan: offPlanFor(h), unverified: isUnverified(h), kcalPer100g: h.kcalPer100g, per100g: h.per100g, portions: h.portions, defaultPortion: h.defaultPortion,
  }));
}
export function createSearchController(opts: { debounceMs?: number } = {}): SearchController {
  const wait = opts.debounceMs ?? SEARCH_DEBOUNCE_MS;
  let timer: ReturnType<typeof setTimeout> | null = null, inFlight: AbortController | null = null, generation = 0;
  let pending: ((r: SearchResult | null) => void) | null = null;
  const stop = (): void => {
    if (timer !== null) { clearTimeout(timer); timer = null; }
    inFlight?.abort(); inFlight = null;
    if (pending) { const resolve = pending; pending = null; resolve(null); }
  };
  return {
    cancel() { generation += 1; stop(); },
    search(q, searchOpts = {}) {
      const mine = ++generation;
      stop();
      return new Promise<SearchResult | null>((resolve, reject) => {
        pending = resolve;
        timer = setTimeout(() => {
          timer = null;
          if (mine !== generation) { resolve(null); return; }
          const ac = new AbortController(); inFlight = ac;
          (searchOpts.discover ? searchFoodDiscovery : searchFoods)(q, { ...searchOpts, signal: ac.signal }).then(
            (r) => { if (pending === resolve) pending = null; resolve(mine === generation ? r : null); },
            (e) => { if (pending === resolve) pending = null; if (mine !== generation || isAbort(e)) resolve(null); else reject(e); },
          );
        }, wait);
      });
    },
  };
}
export function toCachedRevision(detail: FoodDetail, now: number = Date.now()): CachedRevision {
  const per100g = Object.fromEntries(Object.entries(detail.per100g).map(([code, value]) => [code, value.amount]));
  return {
    revision_id: detail.revisionId, catalog_food_id: detail.catalogFoodId, description: detail.description, brand: detail.brand,
    source: detail.source, version_label: detail.catalogVersion, per_100g: per100g,
    portions: detail.portions.map((p) => ({ id: p.id, description: p.description, gramWeight: p.gramWeight, isDefault: p.isDefault })),
    kcalPer100g: detail.kcalPer100g, per100g: detail.simplePer100g, servingPortions: detail.servingPortions,
    defaultPortion: detail.defaultPortion, cached_at: new Date(now).toISOString(),
  };
}
const STRICTNESS = { allowed: 0, unverified: 1, blocked: 2 };
/** Details write over the same revision as a saved scan: they keep what the scan knew and may only tighten its verdict. */
export async function cacheDetail(detail: FoodDetail, now?: number, h: AccountHandle = accountHandle(), stamp = scanRulesStamp()): Promise<CachedRevision> {
  const next = toCachedRevision(detail, now), policy = detail.policy;
  return updateRevision(detail.revisionId, (old) => {
    const tighter = policy && (!old?.gtin14 || !old.policy || STRICTNESS[policy.verdict] > STRICTNESS[old.policy.verdict]);
    return { ...old, ...next, ...(old?.gtin14 ? { version_label: old.version_label, scanned_at: old.scanned_at ?? old.cached_at } : {}),
      ...(tighter ? { policy, rules_epoch: stamp.rulesEpoch, membership_epoch: stamp.membershipEpoch, verdict_epoch: stamp.verdictEpoch } : {}) };
  }, h);
}
export async function getFoodDetail(
  catalogFoodId: number, opts: { revisionId?: number; signal?: AbortSignal; fetchImpl?: typeof fetch; account?: AccountHandle } = {},
): Promise<DetailResult> {
  const h = opts.account ?? accountHandle(), stamp = scanRulesStamp();
  try {
    const res = await accountFetch(h, `/api/foods/${catalogFoodId}`, { signal: opts.signal, headers: { accept: "application/json" } },
      { budget: "search", fetchImpl: opts.fetchImpl });
    if (res.status === 404) return { kind: "not_found" };
    if (res.ok) { const detail = await accountJson<FoodDetail>(h, res); await cacheDetail(detail, undefined, h, stamp); return { kind: "ok", detail }; }
  } catch (e) { rethrowAccountChanged(e); if (isAbort(e)) throw e; }
  const cached = opts.revisionId === undefined ? undefined : await getRevision(opts.revisionId, h);
  return cached ? { kind: "cached", revision: cached } : { kind: "blocked" };
}
