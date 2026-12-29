import { AccountChanged, accountFetch, accountJson, type AccountHandle } from "@/lib/device/account";
import type { Food } from "@/lib/foods";
import { readMealSnapshot, saveMealSnapshot, snapshotEpoch } from "@/lib/foods/meal-snapshot-store";
import { snapshotInputWrites } from "@/lib/sync/idb";
import { mealEvidence, parseMealSnapshot, SNAPSHOT_MAX_AGE_MS, snapshotUsable, SUGGESTIONS_NEED_CONNECTION, type MealEvidence } from "@/lib/meals/snapshot";
import { readPrefRefCache, type FoodPrefRefCache } from "@/lib/foods/prefs-client";
import { foodRulesKey, UNJUDGED_DIET_FLAGS, type VerifiedEligibleSet } from "@/lib/foods/rule-marks";
import { foodRulesEpoch, isNewestRulesToken, noteRulesRevision, noteRulesToken } from "@/lib/foods/rules-epoch";
import type { EligibleFoods, ExcludedFoodRef } from "@/lib/server/eligible-foods";
import { ruleMarkFromWire } from "@/lib/foods/rule-mark-wire";
import { readRulesState, type RulesState } from "@/lib/foods/world/rules-version-client";
import { sameRulesToken, type RulesToken } from "@/lib/foods/world/freshness";
import { openWorldInputs, type OpenWorldInputs } from "@/lib/meals/open-world";
import { parseMealSnapshotV3, snapshotToken, snapshotV3Usable, type MealSnapshotV3 } from "@/lib/meals/snapshot-v3";
import type { RuleMark } from "@/lib/types";
import { heldShoppingFocus } from "@/lib/shopping/focus-client";
import type { FocusState } from "@/lib/shopping/focus";

type VerifiedIds = Pick<EligibleFoods, "eligibleRefIds" | "eligibleFoodIds" | "eligibleCatalogFoodIds">;
type EligibleRead = { set: StampedEligibleSet; state: "stored" | "stale" | "skipped" };
type ClosedCache = { set: StampedEligibleSet; token: RulesState["token"]; key: string; cachedAt: number; boundary: number | null };

const CHECK_RULES_ERR = "Couldn’t check your food rules. Try again.";
export const CLOSED_CACHE_MAX_MS = 10 * 60_000;
const closedCaches = new Map<string, ClosedCache>();
export const resetEligibleCache = () => { closedCaches.clear(); };

/** Verified eligible food set stamped with rule inputs, epoch, age ceiling, and rule boundary. */
export class StampedEligibleSet extends Set<string> implements VerifiedEligibleSet {
  readonly endsAt: number; offlineCopy = false;
  /** For a marked food, the account's record that the mark is about: a food can have two. */
  markedRefs: ReadonlyMap<string, string> = new Map();
  private readonly evidence: MealEvidence | null | undefined;
  private readonly inputsAt: number;
  private readonly openInputs: OpenWorldInputs | undefined;
  private provisional = false; private withdrawn = false; private holdGeneration = 0;
  constructor(
    ids: Iterable<string>, readonly marks: ReadonlyMap<string, RuleMark>, readonly rulesKey: string,
    readonly epoch: number, evidence?: MealEvidence | null, readonly verifiedAt: number = Date.now(),
    readonly accountId?: string, readonly sentences: ReadonlyMap<string, RuleMark> = new Map(),
    open?: OpenWorldInputs, readonly boundary?: number | null, endsAt: number | null | undefined = boundary,
  ) {
    super(ids); this.evidence = evidence;
    this.inputsAt = accountId ? snapshotInputWrites(accountId) : 0;
    this.openInputs = open; this.endsAt = typeof endsAt === "number" ? endsAt : Infinity;
  }
  get open() { return this.revoked ? undefined : this.openInputs; }
  get heldOpen() { return this.openInputs; }
  get isProvisional() { return this.provisional; }
  get isWithdrawn() { return this.withdrawn; }
  get shoppingFocus(): FocusState | null { return this.revoked || !this.accountId ? null : heldShoppingFocus(this.accountId); }
  get meals(): MealEvidence | null | undefined {
    return this.evidence && this.accountId && snapshotInputWrites(this.accountId) !== this.inputsAt ? undefined : this.evidence;
  }
  get ended() { return Date.now() >= this.endsAt; }
  get revoked() {
    return this.provisional || this.withdrawn || this.epoch !== foodRulesEpoch()
      || Date.now() - this.verifiedAt > SNAPSHOT_MAX_AGE_MS || this.ended;
  }
  override has(id: string) { return !this.revoked && super.has(id); }
  markProvisional(): number {
    if (this.openInputs && !this.withdrawn) { this.provisional = true; this.holdGeneration += 1; }
    return this.holdGeneration;
  }
  settleProvisional(verdict: "fresh" | "withdrawn", generation: number): void {
    if (!this.openInputs) return;
    if (verdict === "withdrawn") { this.withdrawn = true; this.provisional = false; }
    else if (generation === this.holdGeneration) this.provisional = false;
  }
}

const mappedRefs = (food: Food, refs: FoodPrefRefCache) =>
  [refs[food.id]?.userRefId, refs[food.id]?.catalogRefId].filter((ref): ref is string => typeof ref === "string");
const judgedKeyOf = (flags: unknown) => (Array.isArray(flags) ? foodRulesKey({ dietPrefs: { flags } }) : UNJUDGED_DIET_FLAGS);
const currentToken = (account: AccountHandle, answered: RulesToken, admitted: RulesToken) =>
  sameRulesToken(answered, admitted) && isNewestRulesToken(admitted, account.userId);
const boundaryHolds = (boundary: number | null | undefined, current: RulesState) =>
  boundary !== undefined && boundary === current.ruleBoundaryAt && (boundary === null || Date.now() < boundary);
const validEligible = (body: unknown): body is EligibleFoods => {
  const row = body as Partial<EligibleFoods> | null;
  return !!row && Array.isArray(row.eligibleRefIds) && Array.isArray(row.eligibleFoodIds) && Array.isArray(row.eligibleCatalogFoodIds);
};
export const needsConnection = (error: unknown) => error instanceof Error && error.message === SUGGESTIONS_NEED_CONNECTION;

function pickExcludedMarks<T extends Pick<ExcludedFoodRef, "refId" | "verdict">, V>(
  foods: Record<string, Food>, refs: FoodPrefRefCache, excluded: readonly T[] | undefined,
  ids: ReadonlySet<string>, toMark: (entry: T) => V | null,
): Map<string, V> {
  const byRef = new Map((excluded ?? []).map((entry) => [entry.refId, entry])), out = new Map<string, V>();
  for (const food of Object.values(foods)) {
    if (food.status !== "eats" || ids.has(food.id)) continue;
    const found = mappedRefs(food, refs).map((ref) => byRef.get(ref)).filter((e): e is T => e !== undefined);
    const chosen = found.find((e) => e.verdict === "blocked") ?? found[0], mark = chosen ? toMark(chosen) : null;
    if (mark) out.set(food.id, mark);
  }
  return out;
}
export const eligibleLocalMarks = (
  foods: Record<string, Food>, refs: FoodPrefRefCache,
  excluded: readonly Pick<ExcludedFoodRef, "refId" | "verdict" | "reason">[] | undefined, ids: ReadonlySet<string>,
) => pickExcludedMarks(foods, refs, excluded, ids, (e) => ({ verdict: e.verdict, reason: e.reason }));
export const eligibleLocalSentences = (
  foods: Record<string, Food>, refs: FoodPrefRefCache,
  excluded: readonly (Pick<ExcludedFoodRef, "refId" | "verdict"> & { mark?: unknown })[] | undefined, ids: ReadonlySet<string>,
) => pickExcludedMarks(foods, refs, excluded, ids, (e) => {
  const mark = ruleMarkFromWire(e.mark); return mark && mark.verdict === e.verdict ? mark : null;
});
export function eligibleLocalFoodIds(foods: Record<string, Food>, refs: FoodPrefRefCache, verified: VerifiedIds): Set<string> {
  const allowedRefs = new Set(verified.eligibleRefIds), allowedFoods = new Set(verified.eligibleFoodIds), ids = new Set<string>();
  for (const food of Object.values(foods)) {
    if (food.status !== "eats") continue;
    const foodRefs = mappedRefs(food, refs);
    if (foodRefs.length > 0 ? foodRefs.every((r) => allowedRefs.has(r))
      : food.catalogFoodId === undefined && allowedFoods.has(food.id)) ids.add(food.id);
  }
  return ids;
}
function stamped(
  foods: Record<string, Food>, refs: FoodPrefRefCache, body: EligibleFoods, startedAt: number,
  meals?: MealEvidence | null, verifiedAt?: number, accountId?: string, boundary?: number | null,
): StampedEligibleSet {
  const ids = eligibleLocalFoodIds(foods, refs, body);
  const set = new StampedEligibleSet(
    Array.isArray(body.preferenceFlags) ? ids : [], eligibleLocalMarks(foods, refs, body.excluded, ids),
    judgedKeyOf(body.preferenceFlags), startedAt, meals, verifiedAt, accountId,
    eligibleLocalSentences(foods, refs, body.excluded, ids), undefined, boundary,
  );
  set.markedRefs = pickExcludedMarks(foods, refs, body.excluded, ids, (e) => e.refId);
  return set;
}
function openStamped(
  foods: Record<string, Food>, refs: FoodPrefRefCache, snapshot: MealSnapshotV3,
  startedAt: number, accountId: string, boundary: number | null | undefined, endsAt: number | null | undefined = boundary,
): StampedEligibleSet {
  const open = openWorldInputs(snapshot, foods, refs), ids = Object.keys(open.foods), body = snapshot.eligible;
  const local = new Set(ids.filter((id) => foods[id] !== undefined));
  const set = new StampedEligibleSet(
    ids, eligibleLocalMarks(foods, refs, body.excluded, local), judgedKeyOf(body.preferenceFlags),
    startedAt, open.evidence, Date.parse(snapshot.computedAt), accountId,
    eligibleLocalSentences(foods, refs, body.excluded, local), open, boundary, endsAt,
  );
  set.markedRefs = pickExcludedMarks(foods, refs, body.excluded, local, (e) => e.refId);
  return set;
}

async function offlineEligible(account: AccountHandle, foods: Record<string, Food>, startedAt: number): Promise<StampedEligibleSet> {
  const stored = await readMealSnapshot(account);
  if (!stored || stored.snapshot.schemaVersion !== 2) throw new Error(SUGGESTIONS_NEED_CONNECTION);
  const refs = readPrefRefCache(account.userId);
  const set = stamped(foods, refs, stored.eligible, startedAt, mealEvidence(stored.snapshot, foods, refs), Date.parse(stored.snapshot.computedAt), account.userId, stored.boundary);
  set.offlineCopy = true;
  return set;
}

async function heldOpenSet(account: AccountHandle, foods: Record<string, Food>, startedAt: number) {
  const stored = await readMealSnapshot(account);
  if (!stored || stored.snapshot.schemaVersion !== 3 || !snapshotV3Usable(stored.snapshot, account.userId)) return { set: null, held: false };
  const current = await readRulesState(account);
  if (current === null) throw new Error(SUGGESTIONS_NEED_CONNECTION);
  if (current.world !== "open" || !currentToken(account, current.token, snapshotToken(stored.snapshot))
    || !Array.isArray(stored.snapshot.eligible.preferenceFlags) || !boundaryHolds(stored.boundary, current)) {
    return { set: null, held: true, state: current };
  }
  return { set: openStamped(foods, readPrefRefCache(account.userId), stored.snapshot, startedAt, account.userId, stored.boundary), held: true };
}

export async function recheckHeldOpenSet(account: AccountHandle, set: StampedEligibleSet): Promise<"closed" | "fresh" | "withdrawn" | "provisional"> {
  const open = set.heldOpen;
  if (!open || set.accountId !== account.userId) return "closed";
  if (set.isWithdrawn) return "withdrawn";
  const generation = set.markProvisional();
  const current = await readRulesState(account);
  if (current === null) return "provisional";
  if (current.world !== "open" || !currentToken(account, current.token, open.token) || !boundaryHolds(set.boundary, current)) {
    set.settleProvisional("withdrawn", generation); return "withdrawn";
  }
  set.settleProvisional("fresh", generation);
  return set.isProvisional ? "provisional" : "fresh";
}
function closedCacheKey(account: AccountHandle, foods: Record<string, Food>, epoch: number, watermark: number): string {
  const refs = readPrefRefCache(account.userId), now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const rows = Object.keys(foods).sort().map((id) => [
    id, foods[id].name, foods[id].status, foods[id].catalogFoodId ?? null, refs[id]?.userRefId ?? null, refs[id]?.catalogRefId ?? null,
  ]);
  return JSON.stringify({ account: account.userId, epoch, watermark, date, rows });
}
function rememberClosedSet(account: AccountHandle, set: StampedEligibleSet, token: RulesState | null, key: string): void {
  const now = Date.now();
  if (!token || token.world !== "closed" || token.ruleBoundaryAt === undefined || set.open
    || (token.ruleBoundaryAt !== null && now >= token.ruleBoundaryAt)) { closedCaches.delete(account.userId); return; }
  closedCaches.set(account.userId, { set, token: token.token, key, cachedAt: now, boundary: token.ruleBoundaryAt });
}
async function closedCacheHolds(account: AccountHandle, foods: Record<string, Food>, cached: ClosedCache): Promise<boolean> {
  const local = () => {
    const now = Date.now();
    return now - cached.cachedAt <= CLOSED_CACHE_MAX_MS && (cached.boundary === null || now < cached.boundary)
      && !cached.set.revoked && cached.set.open === undefined
      && closedCacheKey(account, foods, foodRulesEpoch(), snapshotInputWrites(account.userId)) === cached.key;
  };
  if (!local()) return false;
  const current = await readRulesState(account);
  return !!current && current.world === "closed" && currentToken(account, current.token, cached.token)
    && current.ruleBoundaryAt !== undefined && current.ruleBoundaryAt === cached.boundary && local();
}
export async function loadEligibleLocalFoodIds(account: AccountHandle, foods: Record<string, Food>): Promise<StampedEligibleSet> {
  const cached = closedCaches.get(account.userId);
  if (cached) {
    if (await closedCacheHolds(account, foods, cached)) return cached.set;
    if (closedCaches.get(account.userId) === cached) closedCaches.delete(account.userId);
  }
  const first = await readEligibleOnce(account, foods);
  if (first.state !== "stale") return first.set;
  const second = await readEligibleOnce(account, foods);
  if (second.state !== "stale") return second.set;
  const s = second.set;
  const set = new StampedEligibleSet(s, s.marks, s.rulesKey, s.epoch, null, s.verifiedAt, s.accountId, s.sentences, undefined, s.boundary, s.endsAt);
  set.markedRefs = s.markedRefs;
  return set;
}
async function readEligibleOnce(account: AccountHandle, foods: Record<string, Food>): Promise<EligibleRead> {
  const startedAt = foodRulesEpoch(), inputsAtStart = snapshotInputWrites(account.userId);
  const generation = await snapshotEpoch(account), keyAtStart = closedCacheKey(account, foods, startedAt, inputsAtStart);
  const held = await heldOpenSet(account, foods, startedAt);
  if (held.set) return { set: held.set, state: "skipped" };
  const tokenBefore = held.held ? held.state ?? null : await readRulesState(account);
  let response: Response;
  try { response = await accountFetch(account, "/api/foods/eligible?v=3", { cache: "no-store" }); } catch (error) {
    if (error instanceof AccountChanged) throw error;
    if (held.held) throw new Error(SUGGESTIONS_NEED_CONNECTION);
    return { set: await offlineEligible(account, foods, startedAt), state: "skipped" };
  }
  if (response.status === 409 && (await accountJson<{ error?: string }>(account, response))?.error === "rule_review_required") {
    throw new Error("Review your existing food rules in Foods › Avoids before swapping meals.");
  }
  if (!response.ok) throw new Error(CHECK_RULES_ERR);
  const raw = await accountJson<unknown>(account, response), open = parseMealSnapshotV3(raw);
  if (open) return readOpenAnswer(account, foods, open, startedAt, inputsAtStart, generation, tokenBefore);
  if ((raw as { schemaVersion?: unknown } | null)?.schemaVersion === 3) throw new Error(CHECK_RULES_ERR);
  const snapshot = parseMealSnapshot(raw), body = snapshot ? (raw as { eligible?: unknown }).eligible : raw;
  if (!validEligible(body) || (snapshot && snapshot.accountId !== account.userId)) throw new Error(CHECK_RULES_ERR);
  if (typeof body.rulesRevision === "number" && !noteRulesRevision(body.rulesRevision, account.userId)) throw new Error(CHECK_RULES_ERR);
  const refs = readPrefRefCache(account.userId), boundary = tokenBefore?.ruleBoundaryAt;
  if (!snapshot || !snapshotUsable(snapshot, account.userId) || !Array.isArray(body.preferenceFlags)) {
    return { set: stamped(foods, refs, body, startedAt, undefined, undefined, undefined, boundary), state: "skipped" };
  }
  const state = snapshotInputWrites(account.userId) !== inputsAtStart ? "stale" as const
    : await saveMealSnapshot(account, snapshot, body, generation, boundary).catch(() => "skipped" as const);
  const set = stamped(foods, refs, body, startedAt, mealEvidence(snapshot, foods, refs), Date.parse(snapshot.computedAt), account.userId, boundary);
  if (state === "stored") rememberClosedSet(account, set, tokenBefore, keyAtStart);
  return { set, state };
}
async function readOpenAnswer(
  account: AccountHandle, foods: Record<string, Food>, snapshot: MealSnapshotV3,
  startedAt: number, inputsAtStart: number, generation: number, before: RulesState | null,
): Promise<EligibleRead> {
  if (snapshot.accountId !== account.userId) throw new Error(CHECK_RULES_ERR);
  noteRulesToken(snapshotToken(snapshot), account.userId);
  if (!snapshotV3Usable(snapshot, account.userId)
    || (typeof snapshot.eligible.rulesRevision === "number" && !noteRulesRevision(snapshot.eligible.rulesRevision, account.userId))
    || !Array.isArray(snapshot.eligible.preferenceFlags)) throw new Error(CHECK_RULES_ERR);
  const current = await readRulesState(account);
  if (current === null) throw new Error(SUGGESTIONS_NEED_CONNECTION);
  const [was, boundary] = [before?.ruleBoundaryAt, current.ruleBoundaryAt];
  const crossed = was !== undefined && boundary !== undefined && was !== boundary;
  const until = was === undefined ? undefined : boundary;
  const set = openStamped(foods, readPrefRefCache(account.userId), snapshot, startedAt, account.userId, until, boundary ?? was);
  if (current.world !== "open" || crossed || !currentToken(account, current.token, snapshotToken(snapshot))) {
    return { set: new StampedEligibleSet([], new Map(), set.rulesKey, set.epoch, null, set.verifiedAt,
      account.userId, undefined, undefined, crossed ? Date.now() : until), state: "stale" };
  }
  const state = snapshotInputWrites(account.userId) !== inputsAtStart ? "stale" as const
    : await saveMealSnapshot(account, snapshot, snapshot.eligible as EligibleFoods, generation, until).catch(() => "skipped" as const);
  return { set, state };
}
