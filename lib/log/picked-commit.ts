/** Resolve every picked food (catalog, bundled, or account) onto `commitLogEntry`. */
import { currentAccountOrNull, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { CachedRevision } from "@/lib/db/catalog-cache";
import { dbFood } from "@/lib/food-db";
import { accountPerUnit as sharedAccountPerUnit, foodKcalPerUnit, omitUnmeasured, type Food } from "@/lib/foods";
import { adoptUserFood, bundledFoodUserId, numbersKey, per100gFromBundled, type AdoptableFood } from "@/lib/foods/adopt-client";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
import { uuidV5 } from "@/lib/foods/uuid5";
import { buildCommitRequest, cachedFoodRef, rememberFoodRef, resolveFoodRef } from "@/lib/log-client";
import { commitLogEntry, type CommitResult } from "@/lib/log-commit-client";
import { localDateFor, type LogCommitRequest } from "@/lib/log/contract";
import { mealCard } from "@/lib/log/meal-card";
import { MACRO_CODES, NUTRIENT_UNITS, type NutrientCode } from "@/lib/nutrients/codes";
import { computeSnapshot, computeUnitSnapshot } from "@/lib/nutrients/snapshot";
import type { TimingPath, TimingRun } from "@/lib/timing";
import type { LoggedFood, LoggedItem, Macros, SlotId } from "@/lib/types";

const [PICKED_NAMESPACE, WHOLE_UNIT_SNAP_G] = ["a3c1e0f2-5b7d-4c9e-8f10-2d3e4f5a6b7c", 0.05] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Per100g = Partial<Record<NutrientCode, number>>;
type WireItem = Parameters<typeof buildCommitRequest>[0]["items"][number];
type Line = { itemId: string; unit: string; wire: WireItem | null; card: LoggedFood };

export type LogPick =
  | { source: "catalog"; card: LoggedFood; itemId: string; foodRefId: string | null; revision: CachedRevision; grams: number; qty: number; unit: string; portionId: number | null }
  | { source: "bundled"; card: LoggedFood }
  | { source: "account"; card: LoggedFood; food: Food };
export type RefMinter = (food: AdoptableFood, h: AccountHandle) => Promise<string | null>;
export type CatalogRefResolver = (catalogFoodId: number, h: AccountHandle) => Promise<string | null>;
export type PickedCommitInput = {
  picks: LogPick[]; slot: SlotId; meal?: { name: string; note: string }; at?: Date; tz?: string;
  entryId?: string; account?: AccountHandle | null; mint?: RefMinter; catalogRef?: CatalogRefResolver;
};
export type PreparedCommit = { status: "ready"; req: LogCommitRequest; entry: LoggedFood; date: string; account: AccountHandle };
export type NotSent = { status: "no_ref"; picks: LogPick[]; reason?: "signed_out" | "unresolved" } | { status: "unknown_weight" | "invalid_qty"; picks: LogPick[] };
export type PickPreview = { grams: number; unit: string; macros: Macros; massUnknown?: true };
export type PickedCommit = { status: "sent"; date: string; entry: LoggedFood; result: CommitResult } | NotSent;

const defaultMint: RefMinter = (food, h) => adoptUserFood(food, { account: h });
const defaultCatalogRef: CatalogRefResolver = (id, h) => resolveFoodRef(id, undefined, h);
export const registryOnly: { mint: RefMinter; catalogRef: CatalogRefResolver } = {
  mint: async () => null, catalogRef: async (id, h) => cachedFoodRef(`catalog:${id}`, h),
};

const round1 = (n: number) => Math.round(n * 10) / 10;
const round4 = (n: number) => Math.round(n * 10_000) / 10_000;
const isPositive = (n: number) => Number.isFinite(n) && n > 0;
const isProjectedRow = (food: Food) => UUID.test(food.id);
export const unitGramsOf = (food: Food): number | null => accountUnitGrams(food);
export const accountPerUnit = (food: Food): Per100g | undefined => sharedAccountPerUnit(food) as Per100g | undefined;

export function accountPer100g(food: Food): { per100g: Per100g; unitGrams: number } | null {
  const unitGrams = unitGramsOf(food);
  if (unitGrams === null) return null;
  if (food.nutritionUnknown) return { per100g: {}, unitGrams };
  const k = 100 / unitGrams;
  return { unitGrams, per100g: omitUnmeasured(food, { energy_kcal: round4(foodKcalPerUnit(food) * k), protein: round4(food.perUnit.protein * k), carbohydrate: round4(food.perUnit.carbs * k), fat_total: round4(food.perUnit.fat * k) }) };
}

const snapshotOf = (per100g: Per100g, grams: number | null, qty: number, perUnit?: Per100g): LoggedItem["snapshot"] =>
  grams !== null
    ? (Object.keys(per100g).length === 0 ? {} : computeSnapshot(per100g as Record<NutrientCode, number | null>, grams, { source: "user", source_version: "local", revision_id: null, units: NUTRIENT_UNITS }))
    : (perUnit ? computeUnitSnapshot(perUnit, qty, { source: "user", source_version: "per_unit", revision_id: null, units: NUTRIENT_UNITS }) : {});

const macrosOf = (snapshot: LoggedItem["snapshot"], fallback: Macros): Macros => {
  if (Object.keys(snapshot).length === 0) return fallback;
  const at = (code: NutrientCode) => snapshot[code]?.amount ?? 0;
  return { kcal: Math.round(at(MACRO_CODES.kcal)), protein: round1(at(MACRO_CODES.protein)), carbs: round1(at(MACRO_CODES.carbs)), fat: round1(at(MACRO_CODES.fat)) };
};

async function adoptedLine(args: { food: AdoptableFood; card: LoggedFood; itemId: string; grams: number | null; qty: number; unit: string; foodId: string; h: AccountHandle; mint: RefMinter; perUnit?: Per100g }): Promise<Line> {
  const key = `user-food:${args.food.id}`;
  const ref = cachedFoodRef(key, args.h) ?? await args.mint(args.food, args.h).then((r) => { if (r) rememberFoodRef(key, r, args.h); return r; });
  const snapshot = snapshotOf(args.food.per100g, args.grams, args.qty, args.perUnit);
  const macros = macrosOf(snapshot, args.card.macros);
  const card: LoggedFood = args.grams === null ? { ...args.card, qty: args.qty, grams: 0, massUnknown: true, macros } : { ...args.card, qty: args.qty, grams: args.grams, macros };
  const item: LoggedItem = { id: args.itemId, seq: 1, food_ref_id: ref ?? `local:${args.foodId}`, grams: args.grams, qty: args.qty, unit: args.unit, snapshot, foodId: args.foodId, name: args.food.name, portionLabel: card.portionLabel, macros };
  return { itemId: args.itemId, unit: args.unit, wire: ref ? { id: args.itemId, foodRefId: ref, revision: { revision_id: null }, grams: args.grams, qty: args.qty, unit: args.unit, ...(args.grams === null && args.perUnit ? { perUnit: args.perUnit } : {}) } : null, card: { ...card, items: [item] } };
}

function adoptedPlan(pick: Exclude<LogPick, { source: "catalog" }>): { per100g: Per100g; grams: number | null; unit: string; perUnit?: Per100g } | null {
  if (pick.source === "bundled") {
    const source = dbFood(pick.card.foodId);
    return source ? { per100g: per100gFromBundled(source), grams: pick.card.grams, unit: "portion" } : null;
  }
  const basis = accountPer100g(pick.food);
  if (!basis) { const perUnit = accountPerUnit(pick.food); return { per100g: {}, grams: null, unit: pick.food.unit, ...(perUnit ? { perUnit } : {}) }; }
  const unitMass = round4(basis.unitGrams * pick.card.qty);
  const cardMass = isPositive(pick.card.grams) ? round4(pick.card.grams) : null;
  const inUnits = cardMass === null || Math.abs(cardMass - unitMass) <= WHOLE_UNIT_SNAP_G + 1e-9;
  return { per100g: basis.per100g, grams: inUnits ? unitMass : cardMass!, unit: inUnits ? pick.food.unit : "portion" };
}

export function sheetPreview(pick: LogPick): PickPreview {
  if (pick.source === "catalog") return { grams: pick.grams, unit: pick.unit, macros: pick.card.macros };
  const plan = adoptedPlan(pick);
  if (plan && plan.grams === null && isPositive(pick.card.qty)) return { grams: 0, massUnknown: true, unit: plan.unit, macros: macrosOf(snapshotOf(plan.per100g, null, pick.card.qty, plan.perUnit), pick.card.macros) };
  if (!plan || plan.grams === null || !isPositive(plan.grams)) return { grams: pick.card.grams, unit: pick.source === "account" ? pick.food.unit : "portion", macros: pick.card.macros };
  return { grams: plan.grams, unit: plan.unit, macros: macrosOf(snapshotOf(plan.per100g, plan.grams, pick.card.qty), pick.card.macros) };
}

export function localOnlyCard(card: LoggedFood): LoggedFood {
  const rest = { ...card };
  delete rest.rev;
  return { ...rest, localOnly: true, ...(card.items ? { items: card.items.map((item) => (item.food_ref_id.startsWith("local:") ? item : { ...item, food_ref_id: `local:${item.foodId}` })) } : {}) };
}

const precheck = (pick: LogPick): "invalid_qty" | "unknown_weight" | null =>
  pick.source === "catalog" ? (isPositive(pick.grams) && isPositive(pick.qty) ? null : "invalid_qty")
    : !isPositive(pick.card.qty) ? "invalid_qty"
      : pick.source === "bundled" ? (!isPositive(pick.card.grams) ? "invalid_qty" : dbFood(pick.card.foodId) ? null : "unknown_weight") : null;

function catalogLine(pick: Extract<LogPick, { source: "catalog" }>, ref: string | null): Line {
  const items = pick.card.items?.map((item) => ({ ...item, food_ref_id: ref ?? `local:${pick.card.foodId}` }));
  return {
    itemId: pick.itemId, unit: pick.unit,
    wire: ref ? { id: pick.itemId, foodRefId: ref, revision: pick.revision, grams: pick.grams, qty: pick.qty, unit: pick.unit, portionId: pick.portionId } : null,
    card: pick.foodRefId !== null && ref === pick.foodRefId ? pick.card : { ...pick.card, ...(items ? { items } : {}) },
  };
}

async function resolvePick(pick: LogPick, entryId: string, h: AccountHandle, mint: RefMinter, catalogRef: CatalogRefResolver): Promise<Line | null> {
  if (pick.source === "catalog") {
    try {
      const id = pick.revision.catalog_food_id;
      return catalogLine(pick, pick.foodRefId ?? (typeof id === "number" && Number.isInteger(id) ? await catalogRef(id, h) : null));
    } catch (e) { rethrowAccountChanged(e); return catalogLine(pick, null); }
  }
  const itemId = await uuidV5(PICKED_NAMESPACE, `log-item:${h.userId}:${entryId}:${pick.card.id}`);
  const plan = adoptedPlan(pick);
  if (!plan) return null;
  let food: AdoptableFood;
  let foodId: string;
  if (pick.source === "bundled") {
    const source = dbFood(pick.card.foodId);
    if (!source) return null;
    food = { id: await bundledFoodUserId(source.id, h.userId), name: source.name, per100g: plan.per100g };
    foodId = source.id;
  } else {
    const basis = accountPer100g(pick.food);
    food = { id: await accountFoodRowId(pick.food, h), name: pick.food.name, per100g: plan.per100g, ...(basis ? {} : { unit: pick.food.unit, ...(plan.perUnit ? { perUnit: plan.perUnit } : {}) }), ...(isProjectedRow(pick.food) ? { existing: true as const } : {}) };
    foodId = pick.food.id;
  }
  const line = { food, card: pick.card, itemId, grams: plan.grams, qty: pick.card.qty, unit: plan.unit, foodId, h, ...(plan.perUnit ? { perUnit: plan.perUnit } : {}) };
  try { return await adoptedLine({ ...line, mint }); }
  catch (e) { rethrowAccountChanged(e); return adoptedLine({ ...line, mint: registryOnly.mint }); }
}

export async function accountFoodRowId(food: Food, h: Pick<AccountHandle, "userId">): Promise<string> {
  if (isProjectedRow(food)) return food.id;
  const basis = accountPer100g(food);
  return uuidV5(PICKED_NAMESPACE, basis ? `log-food:${h.userId}:${food.id}:${food.unit}:${basis.unitGrams}:${numbersKey(basis.per100g)}` : `log-food-unit:${h.userId}:${food.id}:${food.unit}`);
}

const entryCard = (input: PickedCommitInput, entryId: string, at: Date, lines: Line[]): LoggedFood =>
  input.meal ? mealCard({ entryId, at, items: lines.map((l) => l.card), catalogItems: lines.map((l) => ({ entryId: l.card.id, itemId: l.itemId, unit: l.unit })), name: input.meal.name, note: input.meal.note })
    : { ...lines[0].card, id: entryId, at: at.toISOString() };

function precheckAll(input: PickedCommitInput): NotSent | null {
  if (!input.meal && input.picks.length !== 1) throw new Error("preparePickedCommit: a single log takes exactly one pick; use `meal`");
  if (input.picks.length === 0) return { status: "invalid_qty", picks: [] };
  for (const status of ["invalid_qty", "unknown_weight"] as const) {
    const bad = input.picks.filter((p) => precheck(p) === status);
    if (bad.length > 0) return { status, picks: bad };
  }
  return null;
}

export async function resolvePickLines(input: PickedCommitInput, h: AccountHandle): Promise<{ entryId: string; lines: Line[] } | null> {
  const only = input.picks.length === 1 && !input.meal ? input.picks[0].card.id : null;
  const entryId = input.entryId ?? (only && UUID.test(only) ? only : await uuidV5(PICKED_NAMESPACE, `${input.meal ? "log-meal" : "log-entry"}:${h.userId}:${input.picks.map((p) => p.card.id).join("|")}`));
  const lines = await Promise.all(input.picks.map((p) => resolvePick(p, entryId, h, input.mint ?? defaultMint, input.catalogRef ?? defaultCatalogRef)));
  return lines.some((l) => l === null) ? null : { entryId, lines: lines as Line[] };
}

export async function provisionalPickedEntry(input: PickedCommitInput, h: AccountHandle): Promise<{ entryId: string; entry: LoggedFood; date: string } | null> {
  if (precheckAll(input) !== null) return null;
  const resolved = await resolvePickLines({ ...input, ...registryOnly }, h);
  if (!resolved) return null;
  const at = input.at ?? new Date();
  const date = localDateFor(at.toISOString(), input.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  return date === null ? null : { entryId: resolved.entryId, entry: entryCard(input, resolved.entryId, at, resolved.lines), date };
}

export async function preparePickedCommit(input: PickedCommitInput): Promise<PreparedCommit | NotSent> {
  const bad = precheckAll(input);
  if (bad) return bad;
  const h = input.account === undefined ? currentAccountOrNull() : input.account;
  if (h === null) return { status: "no_ref", picks: input.picks, reason: "signed_out" };
  const [at, tz] = [input.at ?? new Date(), input.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone];
  const resolved = await resolvePickLines(input, h);
  if (!resolved) return { status: "no_ref", picks: input.picks };
  const unresolved = input.picks.filter((_, i) => resolved.lines[i].wire === null);
  if (unresolved.length > 0) return { status: "no_ref", picks: unresolved, reason: "unresolved" };
  const built = buildCommitRequest({ entryId: resolved.entryId, eatenAt: at, tz, slot: input.slot, ...(input.meal ? { title: input.meal.name.trim() || undefined, note: input.meal.note } : {}), items: (resolved.lines as (Line & { wire: WireItem })[]).map((l) => l.wire) });
  const req: LogCommitRequest = { ...built, local_date: localDateFor(built.eaten_at, tz) ?? built.local_date };
  return { status: "ready", req, entry: entryCard(input, resolved.entryId, at, resolved.lines), date: req.local_date, account: h };
}

export async function commitPickedFoods(input: PickedCommitInput & { timingPath?: TimingPath; run?: TimingRun; fetchImpl?: typeof fetch }): Promise<PickedCommit> {
  const prepared = await preparePickedCommit(input);
  if (prepared.status !== "ready") return prepared;
  const result = await commitLogEntry(prepared.req, { optimistic: { date: prepared.date, entry: prepared.entry }, timingPath: input.timingPath, run: input.run, fetchImpl: input.fetchImpl, account: prepared.account });
  return { status: "sent", date: prepared.date, entry: prepared.entry, result };
}
