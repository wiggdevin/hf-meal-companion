import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeInputHash } from "@/lib/foods/facet-keys";
import { FACETS, facetRubricVersion, OCCASION_RUBRIC_VERSION, RUBRIC_VERSION, rubricVersionsFor, type Facet } from "@/lib/foods/facet-vocabulary";
import { adminClient } from "@/lib/server/admin";
import { MAX_PAGES, PAGE_SIZE } from "@/lib/server/paged-read";

export { FACETS, facetRubricVersion, OCCASION_RUBRIC_VERSION, RUBRIC_VERSION, rubricVersionsFor };
export type { Facet };
export type FacetCacheKey = { foodKey: string; inputHash: string };
export type FacetJudgment = { p: number; rubricVersion: number; judgedAt: string };
export type FoodFacetJudgments = Partial<Record<Facet, FacetJudgment>>;
export type FacetReadResult = Map<string, FoodFacetJudgments> & { readonly errors: number; failed(key: FacetCacheKey): boolean };
type FacetRow = { food_key: unknown; input_hash: unknown; facet: unknown; rubric_version: unknown; p: unknown; judged_at: unknown };
type ParsedRow = { kind: "match"; cacheKey: string; facet: Facet; judgment: FacetJudgment } | { kind: "skip" } | { kind: "error"; cacheKey?: string };

const FACET_SET = new Set<string>(FACETS);
export const FACET_FILTER_MAX_CHARS = 4_000;
const postgresHash = (h: string) => normalizeInputHash(h) ?? (h.startsWith("\\x") ? h.toLowerCase() : `\\x${h.toLowerCase()}`);
const quoted = (v: string) => `"${v.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
const pairFilter = ({ foodKey, inputHash }: FacetCacheKey) => `and(food_key.eq.${quoted(foodKey)},input_hash.eq.${quoted(inputHash)})`;
const reportReadFailure = (keys: number, cause: unknown) => console.warn("[facets] cache read failed", { keys, message: cause instanceof Error ? cause.message : String(cause) });
const withErrors = (map: Map<string, FoodFacetJudgments>, errors: number, failedKeys: ReadonlySet<string>): FacetReadResult =>
  Object.assign(map, { errors, failed: (key: FacetCacheKey) => failedKeys.has(facetCacheKey(key)) });
const finiteNumber = (v: unknown) => (typeof v === "number" || (typeof v === "string" && v.trim()) ? (Number.isFinite(Number(v)) ? Number(v) : null) : null);
export const facetCacheKey = ({ foodKey, inputHash }: FacetCacheKey) => `${foodKey}\u0000${postgresHash(inputHash)}`;

export function chunkPairFilters(filters: readonly string[], maxChars: number = FACET_FILTER_MAX_CHARS): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [], size = 0;
  for (const filter of filters) {
    const cost = encodeURIComponent(filter).length + 3;
    if (current.length && size + cost > maxChars) { chunks.push(current); current = []; size = 0; }
    current.push(filter); size += cost;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

function parseRow(row: FacetRow, wanted: ReadonlySet<string>, wantedFacets: readonly Facet[]): ParsedRow {
  const inputHash = normalizeInputHash(row.input_hash);
  if (typeof row.food_key !== "string" || !inputHash) return { kind: "error" };
  const cacheKey = facetCacheKey({ foodKey: row.food_key, inputHash });
  if (!wanted.has(cacheKey)) return { kind: "skip" };
  if (typeof row.facet !== "string" || !FACET_SET.has(row.facet)) return { kind: "error", cacheKey };
  if (!wantedFacets.includes(row.facet as Facet)) return { kind: "skip" };
  const p = finiteNumber(row.p), rubricVersion = finiteNumber(row.rubric_version);
  if (rubricVersion === null) return { kind: "error", cacheKey };
  if (rubricVersion !== facetRubricVersion(row.facet as Facet)) return { kind: "skip" };
  const date = typeof row.judged_at === "string" || row.judged_at instanceof Date ? new Date(row.judged_at) : null;
  if (p === null || p < 0 || p > 1 || !date || Number.isNaN(date.getTime())) return { kind: "error", cacheKey };
  return { kind: "match", cacheKey, facet: row.facet as Facet, judgment: { p, rubricVersion, judgedAt: date.toISOString() } };
}

/** Read cached facet judgments at each facet's current rubric version; failed keys keep no partial rows. */
export async function readFacets(keys: readonly FacetCacheKey[], facets: readonly Facet[] = FACETS, client?: SupabaseClient): Promise<FacetReadResult> {
  const result = new Map<string, FoodFacetJudgments>(), failedKeys = new Set<string>();
  if (!keys.length || !facets.length) return withErrors(result, 0, failedKeys);
  const requested = [...new Map(keys.map((k) => [facetCacheKey(k), { foodKey: k.foodKey, inputHash: postgresHash(k.inputHash) }])).values()];
  const wanted = new Set(requested.map(facetCacheKey)), wantedFacets = [...new Set(facets)];
  let db: SupabaseClient;
  try { db = client ?? adminClient(); }
  catch (cause) { reportReadFailure(requested.length, cause); for (const k of requested) failedKeys.add(facetCacheKey(k)); return withErrors(result, 1, failedKeys); }
  const chunks = chunkPairFilters(requested.map(pairFilter));
  let offset = 0;
  const chunkKeys = chunks.map((filters) => { const slice = requested.slice(offset, offset + filters.length).map(facetCacheKey); offset += filters.length; return slice; });
  const responses = await Promise.all(chunks.map(async (filters) => {
    const rows: FacetRow[] = [];
    try {
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const from = page * PAGE_SIZE;
        const { data, error } = await db.from("food_facets").select("food_key,input_hash,facet,rubric_version,p,judged_at")
          .in("rubric_version", rubricVersionsFor(wantedFacets)).in("facet", wantedFacets).or(filters.join(","))
          .order("food_key").order("input_hash").order("facet").order("rubric_version").range(from, from + PAGE_SIZE - 1);
        rows.push(...((data ?? []) as FacetRow[]));
        if (error) { reportReadFailure(filters.length, error.message); return { rows, failed: true }; }
        if ((data ?? []).length < PAGE_SIZE) return { rows, failed: false };
      }
      reportReadFailure(filters.length, "page limit reached"); return { rows, failed: true };
    } catch (cause) { reportReadFailure(filters.length, cause); return { rows, failed: true }; }
  }));
  let errors = 0;
  for (const [index, response] of responses.entries()) {
    const parsedRows: Extract<ParsedRow, { kind: "match" }>[] = [];
    let chunkFailed = response.failed;
    if (response.failed) errors += 1;
    for (const row of response.rows) {
      const parsed = parseRow(row, wanted, wantedFacets);
      if (parsed.kind === "skip") continue;
      if (parsed.kind === "error") { errors += 1; if (parsed.cacheKey) failedKeys.add(parsed.cacheKey); else chunkFailed = true; continue; }
      parsedRows.push(parsed);
    }
    if (chunkFailed) for (const k of chunkKeys[index]) failedKeys.add(k);
    for (const parsed of parsedRows) if (!failedKeys.has(parsed.cacheKey)) result.set(parsed.cacheKey, { ...(result.get(parsed.cacheKey) ?? {}), [parsed.facet]: parsed.judgment });
  }
  return withErrors(result, errors, failedKeys);
}
