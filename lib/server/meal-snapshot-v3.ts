/** `GET /api/foods/eligible?v=3`: one-token-window open snapshot (closed or damaged diet list returns v2; 503 on rule errors; 409 on token drift; no cohort fields leave). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAccountPrior, loadSubstituteGraph } from "@/lib/foods/universe/artifacts";
import { deriveItem, type UniverseItem } from "@/lib/foods/universe/derive";
import { UNIVERSE, UNIVERSE_HASH, UNIVERSE_VERSION } from "@/lib/foods/universe/manifest";
import type { AccountPrior } from "@/lib/foods/universe/prior";
import type { SubstituteGraph } from "@/lib/foods/universe/substitutes";
import { effectiveFoodWorld } from "@/lib/foods/world/access";
import { sameRulesToken, type RulesToken } from "@/lib/foods/world/freshness";
import { snapshotFoodsV3, snapshotTaste, type SnapshotFoodsInput } from "@/lib/foods/world/snapshot-foods";
import type { IdentityRefs } from "@/lib/foods/world/taste-inputs";
import type { Occasion } from "@/lib/meals/occasion";
import type { Part } from "@/lib/meals/parts";
import { PREFERENCE_VERSION } from "@/lib/meals/preference";
import { RANKING_VERSION } from "@/lib/meals/snapshot";
import { SNAPSHOT_V3, SNAPSHOT_V3_MAX_BYTES, snapshotV3Size, type MealSnapshotV3, type PlateRuleKey } from "@/lib/meals/snapshot-v3";
import { tasteProfile, type TasteResult } from "@/lib/meals/taste";
import { cuisinesFrom } from "@/lib/profile/cuisines";
import { readDietFlags } from "@/lib/profile/stored-diet-flags";
import { tasteFrom, type TasteDislike } from "@/lib/profile/taste";
import type { RecipeTaste } from "@/lib/recipes/taste-join";
import { HttpError } from "@/lib/server/auth";
import { candidateFoods } from "@/lib/server/candidate-foods";
import { errMsg, queryData } from "@/lib/server/log-shared";
import { mealSnapshot, mealSnapshotParts, snapshotHash, type MealSnapshotDeps, type SnapshotResponse } from "@/lib/server/meal-snapshot";
import { recipeAccessEnabled } from "@/lib/server/recipe-access";
import { readRulesToken } from "@/lib/server/rules-clock";
import { admitHistory, DEFAULT_TASTE_PORTS } from "@/lib/server/taste-admission";
import { readTasteHistory } from "@/lib/server/taste-history";
import { shoppingFocusActive } from "@/lib/shopping/focus";

export type TasteEvidence = { profile: Pick<TasteResult, "m" | "identities">; identities: IdentityRefs };
export type MealSnapshotV3Deps = MealSnapshotDeps & {
  taste?: (client: SupabaseClient, userId: string, today: string, now: Date) => Promise<TasteEvidence>;
  prior?: (account: { countryCode: string | null; sex: "female" | "male" | null; birthYear: number | null }, today: string) => AccountPrior;
  graph?: () => SubstituteGraph | null;
};
type SettingsRow = { cuisines?: unknown; country_code?: unknown; sex?: unknown; birth_year?: unknown;
  diet_prefs?: { flags?: unknown; taste?: unknown } | null; shopping_focus_until?: unknown };
const EMPTY_TASTE: TasteEvidence = { profile: { m: 0, identities: [] }, identities: new Map() };
const str = (v: unknown) => (typeof v === "string" ? v : null);
let overageCount = 0;
let universeParts: Record<string, readonly Part[]> | null = null;
let graphCache: { graph: SubstituteGraph | null } | null = null;
/** Logs size metrics (never names/ids/account) and counts overages; always sends the body complete. */
export function checkByteBudget(body: MealSnapshotV3, maxBytes = SNAPSHOT_V3_MAX_BYTES, buildMs?: number): MealSnapshotV3 {
  const size = snapshotV3Size(body);
  const over = size.bytes > maxBytes;
  if (buildMs !== undefined) console.info("meal snapshot v3: built", { metric: "snapshot_v3_build",
    buildMs: Math.round(buildMs), bytes: size.bytes, maxBytes, over, sections: size.sections, counts: size.counts });
  if (!over) return body;
  overageCount += 1;
  console.error("meal snapshot v3: over the 250 KB target; sending complete body", { metric: "snapshot_v3_overage", count: overageCount, bytes: size.bytes,
    maxBytes, sections: size.sections, counts: size.counts, admittedRefIds: body.admittedRefIds.length, admittedUniverseIds: body.admittedUniverseIds.length });
  return body;
}
export const snapshotV3Overages = (): number => overageCount;
export const resetSnapshotV3Overages = (): void => { overageCount = 0; };
export async function accountTasteEvidence(client: SupabaseClient, userId: string, today: string, now: Date): Promise<TasteEvidence> {
  const history = await readTasteHistory(client, userId, today, DEFAULT_TASTE_PORTS.mixedDishInputs);
  const admitted = await admitHistory(client, userId, history, now, DEFAULT_TASTE_PORTS);
  return { profile: tasteProfile({ today, items: admitted.items, choices: admitted.choices, admitted: admitted.admitted }), identities: history.reps };
}
const allUniverseParts = () => (universeParts ??= Object.fromEntries(UNIVERSE.map(deriveItem)
  .filter((item): item is UniverseItem => item !== null).map((item) => [item.entry.id, item.parts])));
const defaultGraph = () => (graphCache ??= { graph: loadSubstituteGraph() }).graph;
const unavailable = (cause: unknown): never => {
  if (cause instanceof HttpError) throw cause;
  throw new HttpError(503, "admission_unavailable", "Your food rules could not be checked right now.", { cause });
};
const scoresOf = (occasion: Record<string, { score: number; source: string }>, source: string) =>
  Object.fromEntries(Object.entries(occasion).filter(([, s]) => s.source === source).map(([k, s]) => [k, s.score])) as Partial<Record<Occasion, number>>;
async function readOpenSettings(client: SupabaseClient, userId: string) {
  const row = (await queryData<SettingsRow | null>(client.from("user_settings")
    .select("cuisines,country_code,sex,birth_year,diet_prefs,shopping_focus_until").eq("user_id", userId).maybeSingle())) ?? {};
  const diet = readDietFlags(row.diet_prefs);
  if (!diet.readable) throw new Error("diet choices unreadable");
  return { cuisines: cuisinesFrom(row.cuisines), countryCode: str(row.country_code),
    sex: (row.sex === "female" || row.sex === "male" ? row.sex : null) as "female" | "male" | null,
    birthYear: typeof row.birth_year === "number" && Number.isInteger(row.birth_year) ? row.birth_year : null,
    flags: diet.flags,
    dislikes: (tasteFrom(row.diet_prefs?.taste)?.dislikes ?? []) as TasteDislike[], focusUntil: str(row.shopping_focus_until) };
}
async function openWorldInputs(client: SupabaseClient, userId: string, now: Date, deps: MealSnapshotV3Deps) {
  const worldRow = await queryData<{ food_world?: unknown; diet_prefs?: unknown } | null>(
    client.from("user_settings").select("food_world,diet_prefs").eq("user_id", userId).maybeSingle()).catch(unavailable);
  if (effectiveFoodWorld(worldRow?.food_world, userId) !== "open") return null;
  // A damaged diet list admits nothing. The closed answer says so and still carries the blocks that can be read.
  if (!readDietFlags(worldRow?.diet_prefs).readable) return null;
  const t0 = await readRulesToken(client, userId).catch(unavailable);
  const { parts, candidate, settings } = await (async () => {
    try {
      const p = await mealSnapshotParts(client, userId, now, deps);
      const c = await candidateFoods(client, userId, { eligible: async () => p.eligible, now: () => now });
      return { parts: p, candidate: c, settings: await readOpenSettings(client, userId) };
    } catch (error) { return unavailable(error); }
  })();
  if (candidate.world !== "open") return null;
  let tasteFailed = false;
  const taste = await (deps.taste ?? accountTasteEvidence)(client, userId, parts.today, now).catch((error: unknown) => {
    if (error instanceof HttpError && error.status === 409) throw error;
    console.error("meal snapshot v3: taste unavailable", { error: errMsg(error) });
    tasteFailed = true;
    return EMPTY_TASTE;
  });
  const t1 = await readRulesToken(client, userId).catch(unavailable);
  if (!sameRulesToken(t0, candidate.token) || !sameRulesToken(t0, t1)) throw new HttpError(409, "rules_changed", "Your food rules just changed. Try again.");
  const prior = (deps.prior ?? loadAccountPrior)({ countryCode: settings.countryCode, sex: settings.sex, birthYear: settings.birthYear }, parts.today);
  const graph = (deps.graph ?? defaultGraph)();
  const plateRules: PlateRuleKey[] = settings.flags.includes("kosher") ? ["kosher_meat_dairy"] : [];
  const foodsInput: SnapshotFoodsInput = {
    own: parts.rows.map((r) => ({ id: r.id, food: r.food, parts: parts.foods[r.id].parts, family: parts.foods[r.id].family,
      userRefId: r.refs.userRefId, catalogRefId: r.refs.catalogRefId,
      history: scoresOf(parts.foods[r.id].occasion, "history"), facets: scoresOf(parts.foods[r.id].occasion, "facets") })),
    admittedRefIds: candidate.admittedRefIds, admittedUniverseIds: candidate.admittedUniverseIds,
    context: { profile: taste.profile, identities: taste.identities, dislikes: settings.dislikes,
      cuisines: settings.cuisines, prior, universeParts: allUniverseParts(), graph }, plateRules };
  return { parts, candidate, settings, taste, tasteFailed, token: t1 as RulesToken, prior, graph, plateRules, foodsInput };
}
export async function mealSnapshotV3(client: SupabaseClient, userId: string, now: Date = new Date(),
  deps: MealSnapshotV3Deps = {}): Promise<MealSnapshotV3 | SnapshotResponse> {
  const started = performance.now();
  const open = await openWorldInputs(client, userId, now, deps);
  if (!open) return mealSnapshot(client, userId, now, deps);
  const { parts, candidate, settings, taste, token, prior, graph, plateRules, foodsInput } = open;
  const foods = snapshotFoodsV3(foodsInput);
  const priorVersion = prior.prior.status === "loaded" ? "population" : "neutral";
  const graphVersion = graph?.version ?? "none";
  const inputsHash = snapshotHash({ ranking: RANKING_VERSION, pref: PREFERENCE_VERSION, universe: [UNIVERSE_VERSION, UNIVERSE_HASH],
    prior: [priorVersion, prior.cohort], graph: graphVersion, token, plateRules,
    admittedUniverseIds: candidate.admittedUniverseIds, admittedRefIds: candidate.admittedRefIds,
    excluded: candidate.excluded.map((r) => `${r.id}:${r.verdict}:${r.reason}`).sort(),
    eats: [...parts.eligible.eligibleRefIds].sort(), facets: parts.facets.hashPart, history: parts.history.watermark,
    taste: [taste.profile.m, taste.profile.identities.map((r) => [r.key, r.h, r.q])],
    settings: [settings.cuisines, settings.dislikes, settings.flags], today: parts.today }, foods, parts.schedule);
  return checkByteBudget({ schemaVersion: SNAPSHOT_V3, rankingVersion: RANKING_VERSION, universeVersion: UNIVERSE_VERSION,
    universeHash: UNIVERSE_HASH, prefVersion: PREFERENCE_VERSION, priorVersion, graphVersion, accountId: userId,
    rulesVersion: token.rulesVersion, evidenceVersion: token.evidenceVersion, computedAt: now.toISOString(), inputsHash, world: "open",
    focusUntil: recipeAccessEnabled(userId) && shoppingFocusActive(settings.focusUntil, now) ? settings.focusUntil : null,
    plateRules, admittedUniverseIds: [...candidate.admittedUniverseIds], admittedRefIds: [...candidate.admittedRefIds],
    foods, excluded: candidate.excluded.map((r) => ({ id: r.id, verdict: r.verdict, reason: r.reason })), eligible: parts.eligible,
  }, SNAPSHOT_V3_MAX_BYTES, performance.now() - started);
}
/** Pref-2 taste values for recipe/shopping ranking; undefined on closed world, failed read, or failed taste history. */
export async function accountTasteValues(client: SupabaseClient, userId: string, now: Date = new Date(),
  deps: MealSnapshotV3Deps = {}): Promise<RecipeTaste | undefined> {
  try {
    const open = await openWorldInputs(client, userId, now, deps);
    if (!open || open.tasteFailed) return undefined;
    const taste = snapshotTaste(open.foodsInput);
    return Object.keys(taste.values).length ? taste : undefined;
  } catch (error) { console.warn("account taste values unavailable", { error: errMsg(error) }); return undefined; }
}
