/** Meal snapshot v3 contract for open food-world accounts (explicit admitted set + quantized z). Pure. */
import { UNIVERSE_HASH, UNIVERSE_VERSION } from "@/lib/foods/universe/manifest";
import type { RulesToken } from "@/lib/foods/world/freshness";
import { OCCASIONS, type Occasion } from "@/lib/meals/occasion";
import { PREFERENCE_VERSION, PREFERENCE_WEIGHTS, type PreferenceReasonCode, type TasteEntry } from "@/lib/meals/preference";
import { isFreshTimestamp, isRecord, optionalId, RANKING_VERSION } from "@/lib/meals/snapshot";

type EligibleWire = { eligibleRefIds: string[]; eligibleFoodIds: string[]; eligibleCatalogFoodIds: number[]; rulesRevision?: number; preferenceFlags?: string[]; excluded?: { refId: string; verdict: "blocked" | "unknown"; reason: string; name?: string; mark?: unknown }[] };
export const SNAPSHOT_V3 = 3;
export type FacetOutcome = "present" | "absent" | "unknown";
export type PlateEvidence = { meat: FacetOutcome; dairy: FacetOutcome };
const PLATE_RULES = ["kosher_meat_dairy"] as const;
export type PlateRuleKey = (typeof PLATE_RULES)[number];
export type SnapshotFoodV3 = {
  userRefId: string | null; catalogRefId: string | null; universeId: string | null; source: "favored" | "universe";
  history?: Partial<Record<Occasion, number>>; facets?: Partial<Record<Occasion, number>>;
  z: TasteEntry; reasons: PreferenceReasonCode[]; plate?: PlateEvidence;
};
type ExcludedCandidateWire = { id: string; verdict: "blocked" | "unverified"; reason: string };
export type MealSnapshotV3 = {
  schemaVersion: typeof SNAPSHOT_V3; rankingVersion: string; universeVersion: string; universeHash: string;
  prefVersion: string; priorVersion: string; graphVersion: string; accountId: string;
  rulesVersion: number; evidenceVersion: number; computedAt: string; inputsHash: string; world: "open";
  focusUntil: string | null; plateRules: PlateRuleKey[]; admittedUniverseIds: string[]; admittedRefIds: string[];
  foods: Record<string, SnapshotFoodV3>; excluded: ExcludedCandidateWire[]; eligible: EligibleWire;
};
export const SNAPSHOT_V3_MAX_BYTES = 250 * 1024;
export const SNAPSHOT_V3_SECTIONS = ["foods", "admittedUniverseIds", "admittedRefIds", "excluded", "eligible"] as const;
const REASONS: readonly PreferenceReasonCode[] = ["favored", "disliked", "eaten", "chosen", "not_this", "on_list", "in_pantry", "like_liked", "like_disliked", "cuisine", "popular", "less_common", "soft_rule"];
const OUTCOMES: readonly FacetOutcome[] = ["present", "absent", "unknown"];
const STRING_FIELDS = ["rankingVersion", "universeVersion", "universeHash", "prefVersion", "priorVersion", "graphVersion", "accountId", "computedAt", "inputsHash"] as const;
const GRID = Math.round(1 / PREFERENCE_WEIGHTS.quantum);
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const uniqueIds = (v: unknown): v is string[] => Array.isArray(v) && v.every(nonEmpty) && new Set(v).size === v.length;
const counter = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isUnit = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;

export function snapshotV3Size(body: MealSnapshotV3) {
  const bytesOf = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
  const entries = Object.values(body.foods);
  return {
    bytes: bytesOf(body),
    sections: Object.fromEntries(SNAPSHOT_V3_SECTIONS.map((n) => [n, bytesOf(body[n])])) as Record<(typeof SNAPSHOT_V3_SECTIONS)[number], number>,
    counts: { foods: entries.length, favored: entries.filter((e) => e.source === "favored").length, universe: entries.filter((e) => e.source === "universe").length, excluded: body.excluded.length },
  };
}

export function onZGrid(value: unknown): value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > PREFERENCE_WEIGHTS.zCap) return false;
  const steps = value * GRID;
  return Math.abs(steps - Math.round(steps)) < 1e-9 && Math.round(steps) / GRID === value;
}

function parseOccasionMap(value: unknown, check: (v: unknown) => v is number): Partial<Record<Occasion, number>> | null | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return null;
  const out: Partial<Record<Occasion, number>> = {};
  for (const [k, v] of Object.entries(value)) { if (!OCCASIONS.includes(k as Occasion) || !check(v)) return null; out[k as Occasion] = v; }
  return out;
}

function parseFood(v: unknown): SnapshotFoodV3 | null {
  if (!isRecord(v) || !optionalId(v.userRefId) || !optionalId(v.catalogRefId) || !optionalId(v.universeId)) return null;
  if (v.source !== "favored" && v.source !== "universe") return null;
  const history = parseOccasionMap(v.history, isUnit);
  const facets = parseOccasionMap(v.facets, isUnit);
  const occ = isRecord(v.z) && onZGrid(v.z.base) ? parseOccasionMap(v.z.occasion, onZGrid) : null;
  const z: TasteEntry | null = occ === null || !isRecord(v.z) || !onZGrid(v.z.base) ? null : occ ? { base: v.z.base, occasion: occ } : { base: v.z.base };
  const plate = v.plate === undefined ? undefined
    : isRecord(v.plate) && OUTCOMES.includes(v.plate.meat as FacetOutcome) && OUTCOMES.includes(v.plate.dairy as FacetOutcome)
      ? { meat: v.plate.meat as FacetOutcome, dairy: v.plate.dairy as FacetOutcome } : null;
  if (history === null || facets === null || z === null || plate === null) return null;
  if (!Array.isArray(v.reasons) || !v.reasons.every((c) => REASONS.includes(c as PreferenceReasonCode))) return null;
  return {
    userRefId: v.userRefId as string | null, catalogRefId: v.catalogRefId as string | null, universeId: v.universeId as string | null, source: v.source,
    ...(history ? { history } : {}), ...(facets ? { facets } : {}), z, reasons: [...v.reasons] as PreferenceReasonCode[], ...(plate ? { plate } : {}),
  };
}

export function parseMealSnapshotV3(body: unknown): MealSnapshotV3 | null {
  if (!isRecord(body) || body.schemaVersion !== SNAPSHOT_V3 || body.world !== "open") return null;
  if (STRING_FIELDS.some((k) => !nonEmpty(body[k])) || !Number.isFinite(Date.parse(body.computedAt as string))) return null;
  if (!counter(body.rulesVersion) || !counter(body.evidenceVersion)) return null;
  if (!(body.focusUntil === null || (nonEmpty(body.focusUntil) && Number.isFinite(Date.parse(body.focusUntil))))) return null;
  if (!Array.isArray(body.plateRules) || !body.plateRules.every((r) => PLATE_RULES.includes(r as PlateRuleKey))) return null;
  if (!uniqueIds(body.admittedUniverseIds) || !uniqueIds(body.admittedRefIds) || !isRecord(body.foods) || !Array.isArray(body.excluded)) return null;
  if (!isRecord(body.eligible) || !Array.isArray(body.eligible.eligibleRefIds) || !Array.isArray(body.eligible.eligibleFoodIds) || !Array.isArray(body.eligible.eligibleCatalogFoodIds)) return null;
  const excluded: ExcludedCandidateWire[] = [];
  for (const row of body.excluded) {
    if (!isRecord(row) || !nonEmpty(row.id) || (row.verdict !== "blocked" && row.verdict !== "unverified") || typeof row.reason !== "string") return null;
    excluded.push({ id: row.id, verdict: row.verdict, reason: row.reason });
  }
  const universe = new Set(body.admittedUniverseIds);
  const refs = new Set(body.admittedRefIds);
  const foods: Record<string, SnapshotFoodV3> = {};
  for (const [id, value] of Object.entries(body.foods)) {
    const food = parseFood(value);
    if (!food) return null;
    const ok = food.source === "universe" ? food.universeId !== null && universe.has(food.universeId) && id === `universe:${food.universeId}`
      : [food.userRefId, food.catalogRefId].some((r) => r !== null && refs.has(r)) && [food.userRefId, food.catalogRefId].every((r) => r === null || refs.has(r));
    if (!ok) return null;
    foods[id] = food;
  }
  return {
    schemaVersion: SNAPSHOT_V3, rankingVersion: body.rankingVersion as string, universeVersion: body.universeVersion as string, universeHash: body.universeHash as string,
    prefVersion: body.prefVersion as string, priorVersion: body.priorVersion as string, graphVersion: body.graphVersion as string, accountId: body.accountId as string,
    rulesVersion: body.rulesVersion, evidenceVersion: body.evidenceVersion, computedAt: body.computedAt as string, inputsHash: body.inputsHash as string, world: "open",
    focusUntil: body.focusUntil as string | null, plateRules: [...body.plateRules] as PlateRuleKey[],
    admittedUniverseIds: [...body.admittedUniverseIds], admittedRefIds: [...body.admittedRefIds], foods, excluded, eligible: body.eligible as EligibleWire,
  };
}

export const snapshotToken = (s: Pick<MealSnapshotV3, "rulesVersion" | "evidenceVersion">): RulesToken => ({ rulesVersion: s.rulesVersion, evidenceVersion: s.evidenceVersion });
export const snapshotV3Usable = (s: MealSnapshotV3 | null | undefined, accountId: string, now = Date.now()): s is MealSnapshotV3 =>
  !!s && s.accountId === accountId && s.rankingVersion === RANKING_VERSION && s.prefVersion === PREFERENCE_VERSION
  && s.universeVersion === UNIVERSE_VERSION && s.universeHash === UNIVERSE_HASH && isFreshTimestamp(s.computedAt, now);
