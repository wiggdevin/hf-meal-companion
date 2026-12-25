"use client";

// Single serialized path for Dash edits to plan slots (apply, restore, series rollback, Undo).
import { dateInZone, mealName, slotContext, type ApplyResult, type DayFacts, type SlotContext, type SlotUndoState, type UndoToken } from "@/lib/coach/apply-shared";
import { nameOnAvoid } from "@/lib/coach/avoid-now";
import { newLines } from "@/lib/coach/line-diff";
import { onAvoid, readRules, REFUSED, rulesRefusal } from "@/lib/coach/plan-food-recheck";
import { AccountChanged, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { withinBudget } from "@/lib/fetch-with-deadline";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { componentRuleMark, currentEligibleView, isVerifiedEligibleSet, openWorldOf, recipeRuleMark } from "@/lib/foods/rule-marks";
import { foodRulesEpoch, isNewestRulesToken, recipeVerdictEpoch } from "@/lib/foods/rules-epoch";
import { sameRulesToken } from "@/lib/foods/world/freshness";
import { pastBoundary, type RulesStamp } from "@/lib/foods/world/rules-stamp";
import type { RulesState } from "@/lib/foods/world/rules-version-client";
import { livePool } from "@/lib/meals/open-world";
import { componentsForSlot } from "@/lib/plan/slot-override";
import { slotState } from "@/lib/plan/override-state";
import { isSkipped } from "@/lib/plan/skip-override";
import type { PlanWriteOpts } from "@/lib/plan-day-client";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import { avoidedLine, localAvoids } from "@/lib/recipes/local-avoid";
import { getFoods, loadStore } from "@/lib/store";
import { serializePlanDay } from "@/lib/sync/plan-day-queue";
import type { FoodComponent, SlotId, SlotOverride, StoredDay } from "@/lib/types";

export class Refused extends Error {}
export const orRefused = (work: Promise<ApplyResult>): Promise<ApplyResult> =>
  work.catch((error: unknown) => { if (error instanceof Refused) return { status: "failed", reason: error.message }; throw error; });

type Say = { avoid: (food: string) => string; blocked: (food: string) => string; unknown: (food: string) => string; offline: string };
const SAVING: Say = {
  avoid: onAvoid, offline: REFUSED.offline,
  blocked: (f) => `${f} goes against your food rules now, so nothing was saved.`,
  unknown: (f) => `I can’t check ${f} against your food rules, so nothing was saved.`,
};
const undoing = (slot: SlotId): Say => {
  const left = `so Undo left ${mealName(slot)} alone.`;
  return {
    avoid: (f) => `${f} is on your Avoid list now, ${left}`,
    blocked: (f) => `${f} goes against your food rules now, ${left}`,
    unknown: (f) => `I can’t check ${f} against your food rules, ${left}`,
    offline: `I can’t check your food rules right now, ${left} Connect and try again.`,
  };
};

type Evidence = { set: ReadonlySet<string>; state: RulesState; sameRules: boolean; seen: number; epoch: number };
const sameState = (a: RulesState, b: RulesState) => sameRulesToken(a.token, b.token) && a.ruleBoundaryAt === b.ruleBoundaryAt;
const stillGood = (set: ReadonlySet<string>, state: RulesState) =>
  !(isVerifiedEligibleSet(set) && set.revoked) && Date.now() < (state.ruleBoundaryAt ?? Infinity);

// Cache verified foods per series until rules move or the next dated rule boundary passes.
export function evidenceFor(h: AccountHandle, appliedUnder: RulesStamp | "unstamped" | null): () => Promise<Evidence | null> {
  let held: { set: ReadonlySet<string>; state: RulesState } | null = null;
  let epoch = foodRulesEpoch();
  const rules = async () => { epoch = foodRulesEpoch(); const state = await readRules(h); assertCurrent(h); return state; };
  const make = (set: ReadonlySet<string>, state: RulesState): Evidence => ({
    set, state, epoch, seen: recipeVerdictEpoch(),
    sameRules: appliedUnder === "unstamped" || (appliedUnder !== null && rulesRefusal(appliedUnder, state) === null),
  });
  return async () => {
    let before = await rules();
    if (held && before?.ruleBoundaryAt !== undefined && sameState(held.state, before) && stillGood(held.set, before)) return make(held.set, before);
    for (let reads = 0; before !== null && reads < 2; reads += 1) {
      const set = await withinBudget(loadEligibleLocalFoodIds(h, getFoods()).catch((e: unknown) => { rethrowAccountChanged(e); return null; }), "prefs", null);
      assertCurrent(h);
      if (set === null || set.offlineCopy) return null;
      const after = await rules();
      if (after !== null && sameState(before, after) && stillGood(set, after)) { held = { set, state: after }; return make(set, after); }
      before = after;
    }
    return null;
  };
}

async function acceptedRecipes(h: AccountHandle, date: string): Promise<DayFacts["recipes"] | null> {
  const rows = await withinBudget(loadAcceptedRecipeSelections(date, date).catch((e: unknown) => {
    if (e instanceof AccountChanged) throw e;
    return e instanceof Error && e.cause === 404 ? [] : null; // 404 means recipes are off for this account
  }), "prefs", null);
  assertCurrent(h);
  return rows;
}
const recipeLiesOver = (rows: DayFacts["recipes"], date: string, slot: SlotId) => {
  const store = loadStore();
  return withAcceptedRecipeSelections(store, rows).days[date]?.itemOverrides?.[slot] !== store.days[date]?.itemOverrides?.[slot];
};

export type PlanEdit = {
  shows: FoodComponent[] | "plan" | "same"; recipe?: SlotOverride | null;
  judged?: readonly FoodComponent[]; write: (opts: PlanWriteOpts) => Promise<StoredDay>;
};

const shownLines = (override: SlotOverride | null | undefined, planned: FoodComponent[]): FoodComponent[] =>
  isSkipped(override ?? undefined) ? [] : componentsForSlot(planned, override ?? undefined);
const isRecipe = (o: SlotOverride | null | undefined): o is SlotOverride => o?.baseMealId?.startsWith("recipe:") === true;
const normWords = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");

function avoidRefusalFor(h: AccountHandle, fresh: ReturnType<typeof newLines>, recipe: SlotOverride | null | undefined, say: Say): string | null {
  const held = fresh.find(({ line }) => nameOnAvoid(h, line.name));
  if (held) return say.avoid(held.line.name);
  if (!fresh.length || !isRecipe(recipe)) return null;
  const avoids = localAvoids(getFoods());
  if (!avoids.families.size && !avoids.ids.size) return null;
  if (!recipe.ruleIngredients?.length) return say.unknown(fresh[0].line.name);
  const name = avoidedLine(recipe.ruleIngredients.map((ingredient) => ({ name: ingredient })), avoids);
  return name ? say.avoid(name) : null;
}

function ruleRefusal(line: FoodComponent, recipe: SlotOverride | null, { set, sameRules }: Evidence, say: Say): string | null {
  const foods = getFoods(), view = currentEligibleView(foods, loadStore().settings, set), open = openWorldOf(set);
  const pool = open && Object.values(livePool(open, foods));
  const mark = recipe ? recipeRuleMark(recipe, foods, view) : componentRuleMark(line, foods, view, pool);
  if (mark?.verdict === "blocked") return say.blocked(line.name);
  // Cleared food speaks for its own name only, not the whole family.
  if (!mark && !recipe && !sameRules && ![...Object.values(foods).filter((f) => view?.ids.has(f.id)), ...pool ?? []].some((f) => normWords(f.name) === normWords(line.name))) {
    return say.unknown(line.name);
  }
  return mark && !(sameRules && view && recipe?.ruleMark?.verdict !== "blocked") ? say.unknown(line.name) : null;
}

export async function writeSlot(input: {
  account: AccountHandle; date: string; slot: SlotId; mode: "save" | "undo";
  recheck?: () => Promise<void>; rules?: RulesStamp | null; evidence: () => Promise<Evidence | null>;
  hidden?: true; lines?: true; edit: (now: SlotContext) => PlanEdit;
}): Promise<StoredDay> {
  const { account: h, date, slot, rules: stamp } = input;
  const say = input.mode === "undo" ? undoing(slot) : SAVING;
  return serializePlanDay(date, async () => {
    assertCurrent(h);
    const recipes = input.lines ? await acceptedRecipes(h, date) : null;
    const askedAt = foodRulesEpoch();
    await input.recheck?.();
    assertCurrent(h);
    const prev = loadStore().days[date]?.itemOverrides?.[slot] ?? null;
    let now = slotContext(date, slot) ?? (input.hidden ? { baseMealId: prev?.baseMealId ?? null, components: [], planned: [], previous: prev } : null);
    if (!now) throw new Refused(`No ${mealName(slot)} was found on ${date}.`);
    let evidence: Evidence | null = null;
    if (input.lines) {
      if (recipes && recipeLiesOver(recipes, date, slot)) throw new Refused(`${mealName(slot)} is a recipe you planned, so I left it as it is. Change it on the meal card.`);
      if (now.previous === null || now.previous.followPlan) {
        evidence = recipes && await input.evidence();
        if (recipes === null || evidence === null) throw new Refused(say.offline);
        now = slotContext(date, slot, { eligible: evidence.set, recipes }) ?? now;
      }
    }
    const { shows, recipe, judged = [], write } = input.edit(now);
    const fresh = shows === "same" ? [] : newLines(shownLines(now.previous, now.planned), shows === "plan" ? now.planned : shows);
    const checkAvoid = () => { const refusal = avoidRefusalFor(h, fresh, recipe, say); if (refusal) throw new Refused(refusal); };
    checkAvoid();
    const asks = shows === "plan" ? [] : fresh.filter(({ line, more }) => more && !(stamp && judged.includes(line))).map(({ line }) => line);
    if (asks.length) evidence ??= await input.evidence();
    if (asks.length && evidence === null) throw new Refused(say.offline);
    const judgedUnder = judged.length ? stamp : null;
    const moved = judgedUnder && evidence && rulesRefusal(judgedUnder, evidence.state);
    if (moved) throw new Refused(moved);
    const was = slotState(now.previous);
    return write({ account: h, held: true, guard: (day) => {
      if (slotState(day?.itemOverrides?.[slot]) !== was) throw new Refused(`${mealName(slot)} changed just now, so nothing was saved. Try again.`);
      checkAvoid();
      if (judgedUnder && (pastBoundary(judgedUnder) || !isNewestRulesToken(judgedUnder, h.userId) || foodRulesEpoch() !== (evidence?.epoch ?? askedAt))) throw new Refused(REFUSED.stale);
      if (evidence && (evidence.seen !== recipeVerdictEpoch() || evidence.epoch !== foodRulesEpoch() || !stillGood(evidence.set, evidence.state))) throw new Refused(say.offline);
      for (const line of asks) {
        const refusal = evidence && ruleRefusal(line, isRecipe(recipe) ? recipe : null, evidence, say);
        if (refusal) throw new Refused(refusal);
      }
    } });
  });
}

type Clock = { now?: Date; tz?: string };
/** A series waits for a tap, and that can come days later. A day that is over, or a meal that they had, stays what it was. */
export const stillAhead = (date: string, slot: SlotId, ctx: Clock): boolean =>
  date >= (dateInZone(ctx.now ?? new Date(), ctx.tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone) ?? "") && !loadStore().days[date]?.eaten?.[slot];
export const openDates = (dates: SlotUndoState[], ctx: Clock): SlotUndoState[] => (dates.length === 1 ? dates : dates.filter((t) => stillAhead(t.date, t.slot, ctx)));

export function undoRefusal(h: AccountHandle, token: UndoToken, ctx: Clock): string | null {
  const back = token.kind === "skip_slot" || token.kind === "restore_slot" ? [token]
    : token.kind !== "set_slot_meal" && token.kind !== "plan_meals" ? [] : "dates" in token ? openDates(token.dates, ctx) : [token];
  for (const { date, slot, previous } of back) {
    const planned = slotContext(date, slot)?.planned ?? [];
    const refusal = avoidRefusalFor(h, newLines(shownLines(loadStore().days[date]?.itemOverrides?.[slot], planned), shownLines(previous, planned)), previous, undoing(slot));
    if (refusal) return refusal;
  }
  return null;
}
