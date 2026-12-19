/** Meal snapshot v2 wire contract, freshness checks, and shared ref lookup helpers. Pure. */
import type { Food } from "@/lib/foods";
import { OCCASIONS, type Occasion } from "@/lib/meals/occasion";
import { byCode, foodKey, type Part } from "@/lib/meals/parts";

export const SNAPSHOT_SCHEMA_VERSION = 2;
export const RANKING_VERSION = "o2.1";
export const SNAPSHOT_MAX_AGE_MS = 7 * 86_400_000;
export const SUGGESTIONS_NEED_CONNECTION = "Suggestions need a connection";
type OccasionSource = "history" | "curated" | "facets" | "neutral";
export type OccasionScore = { score: number; source: OccasionSource };
export type SnapshotFood = { userRefId: string | null; catalogRefId: string | null; parts: Part[]; occasion: Record<Occasion, OccasionScore>; family: string | null };
export type MealSnapshotV2 = { schemaVersion: typeof SNAPSHOT_SCHEMA_VERSION; rankingVersion: string; accountId: string; computedAt: string; inputsHash: string; foods: Record<string, SnapshotFood> };
export type MealEvidence = { accountId: string; computedAt: string; history: Readonly<Record<string, Partial<Record<Occasion, number>>>>; facets?: Readonly<Record<string, Partial<Record<Occasion, number>>>> };
export type LocalRefs = Readonly<Record<string, { userRefId?: string; catalogRefId?: string } | undefined>>;

const PARTS: readonly Part[] = ["anchor", "protein", "starch", "veg", "fruit", "fat"];
const SOURCES: readonly OccasionSource[] = ["history", "curated", "facets", "neutral"];

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const optionalId = (v: unknown) => v === null || (typeof v === "string" && v.length > 0);
export const isFreshTimestamp = (computedAt: string, now: number) => {
  const at = Date.parse(computedAt);
  return Number.isFinite(at) && now - at <= SNAPSHOT_MAX_AGE_MS && at - now <= 5 * 60_000;
};

export function indexByRef<T extends { userRefId: string | null; catalogRefId: string | null }>(foods: Readonly<Record<string, T>>, include: (e: T) => boolean = () => true) {
  const byRef = new Map<string, T>();
  for (const id of Object.keys(foods).sort(byCode)) {
    const entry = foods[id];
    if (!include(entry)) continue;
    if (entry.userRefId && !byRef.has(entry.userRefId)) byRef.set(entry.userRefId, entry);
    if (entry.catalogRefId && !byRef.has(entry.catalogRefId)) byRef.set(entry.catalogRefId, entry);
  }
  return byRef;
}

export const findSnapshotEntry = <T>(food: Food, refs: LocalRefs, foods: Readonly<Record<string, T>>, byRef: ReadonlyMap<string, T>) => {
  const own = refs[food.id];
  return (own?.userRefId ? byRef.get(own.userRefId) : undefined) ?? (own?.catalogRefId ? byRef.get(own.catalogRefId) : undefined)
    ?? foods[food.id] ?? (food.catalogFoodId !== undefined ? foods[`catalog:${food.catalogFoodId}`] : undefined);
};

function parseFood(v: unknown): SnapshotFood | null {
  if (!isRecord(v) || !optionalId(v.userRefId) || !optionalId(v.catalogRefId) || !Array.isArray(v.parts) || !v.parts.every((p) => PARTS.includes(p as Part))) return null;
  if (!(v.family === null || typeof v.family === "string") || !isRecord(v.occasion)) return null;
  const occasion = {} as Record<Occasion, OccasionScore>;
  for (const k of OCCASIONS) {
    const r = v.occasion[k];
    if (!isRecord(r) || typeof r.score !== "number" || !Number.isFinite(r.score) || r.score < 0 || r.score > 1 || !SOURCES.includes(r.source as OccasionSource)) return null;
    occasion[k] = { score: r.score, source: r.source as OccasionSource };
  }
  return { userRefId: v.userRefId as string | null, catalogRefId: v.catalogRefId as string | null, parts: [...v.parts] as Part[], occasion, family: v.family as string | null };
}

export function parseMealSnapshot(body: unknown): MealSnapshotV2 | null {
  if (!isRecord(body) || body.schemaVersion !== SNAPSHOT_SCHEMA_VERSION || typeof body.rankingVersion !== "string" || typeof body.accountId !== "string"
    || !body.accountId || typeof body.computedAt !== "string" || !Number.isFinite(Date.parse(body.computedAt)) || typeof body.inputsHash !== "string" || !isRecord(body.foods)) return null;
  const foods: Record<string, SnapshotFood> = {};
  for (const [id, v] of Object.entries(body.foods)) { const food = parseFood(v); if (!food) return null; foods[id] = food; }
  return { schemaVersion: SNAPSHOT_SCHEMA_VERSION, rankingVersion: body.rankingVersion, accountId: body.accountId, computedAt: body.computedAt, inputsHash: body.inputsHash, foods };
}

export const snapshotUsable = (s: MealSnapshotV2 | null | undefined, accountId: string, now = Date.now()): s is MealSnapshotV2 =>
  !!s && s.accountId === accountId && s.rankingVersion === RANKING_VERSION && isFreshTimestamp(s.computedAt, now);

export function mealEvidence(snapshot: MealSnapshotV2, foods: Readonly<Record<string, Food>> | readonly Food[], refs: LocalRefs = {}): MealEvidence {
  const byRef = indexByRef(snapshot.foods);
  const list = (Array.isArray(foods) ? [...foods] : Object.values(foods)) as Food[];
  const history: Record<string, Partial<Record<Occasion, number>>> = {};
  const facets: Record<string, Partial<Record<Occasion, number>>> = {};
  for (const food of [...list].sort((a, b) => byCode(a.id, b.id))) {
    const entry = food.status === "eats" ? findSnapshotEntry(food, refs, snapshot.foods, byRef) : undefined;
    if (!entry) continue;
    for (const o of OCCASIONS) {
      const row = entry.occasion[o];
      if (row.source !== "history" && row.source !== "facets") continue;
      const own = ((row.source === "history" ? history : facets)[foodKey(food)] ??= {});
      own[o] = Math.max(own[o] ?? 0, row.score);
    }
  }
  return { accountId: snapshot.accountId, computedAt: snapshot.computedAt, history, ...(Object.keys(facets).length ? { facets } : {}) };
}

export function evidenceKey(evidence: MealEvidence | null | undefined): string {
  if (evidence === undefined) return "curated";
  if (evidence === null) return "none";
  const facets = evidence.facets ?? {};
  return JSON.stringify([evidence.accountId, evidence.computedAt, Object.keys(evidence.history).sort().map((k) => [k, evidence.history[k]]),
    ...(Object.keys(facets).length ? [Object.keys(facets).sort().map((k) => [k, facets[k]])] : [])]);
}
