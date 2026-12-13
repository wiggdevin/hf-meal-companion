"use client";

/**
 * The one way Dash changes a meal on the plan: an apply, a restore, a series rollback and an Undo.
 *
 * It takes the date's write queue first. Only then, with every earlier write of that date settled,
 * it reads the slot, lets the caller work out its edit from that, checks each food the slot would
 * show that it does not show now, and writes. Nothing is decided before the turn comes, so a mark, a
 * rule or an edit that arrived while the write waited always counts.
 *
 * The check (JG-002). It can only refuse:
 *  - a line that is new on the slot, also one made smaller, is never a food on Avoid. This phone's
 *    marks by name family, read again inside the write's own transaction;
 *  - a line added, brought back or made larger must also pass the hard rules and allergies of now.
 *    The foods the action itself names were judged in the turn, so `recheck` asks for those whether
 *    the rules moved, and the answer's stamp must also match the last rules read and whatever this
 *    phone knows at the write itself. Any other line needs the account's verified foods
 *    (lib/foods/rule-marks.ts), read in the same turn with the same rules before and after them and
 *    still good at the write. Rules that cannot be read, or that keep moving, refuse;
 *  - an Undo under the very rules its action was applied under may bring back a line those foods
 *    say nothing about: the line was on the meal a moment ago under the same rules. A skip keeps no
 *    record of its rules, and it took the meal away without judging it, so its Undo does the same
 *    (JG-016). A line they say is blocked stays away, and so does a recipe last marked blocked;
 *  - a recipe that comes back is also checked by its ingredients against this phone's Avoid marks,
 *    and stays away when there are marks and it names no ingredients.
 * Taking a food away needs no check and works offline, and so does a meal that follows the plan
 * again: the planner only uses admitted foods.
 */
import { mealName, slotContext, type ApplyResult, type DayFacts, type SlotContext, type UndoToken } from "@/lib/coach/apply-shared";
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

/*
 * What it does not see (register: JG-002, open). It only adds refusals to the write it guards:
 *  - a rule saved on another device after the turn's last read of the rules, before the write lands;
 *  - `sameRules` speaks for the rules only, never for the meal that comes back;
 *  - a line is matched by name, not by the food it once was.
 * Closing these needs the server to check the rules version in the write itself.
 */

/** A write that was refused: nothing changed, and the message is for the person. */
export class Refused extends Error {}

/** An apply's refusal as its result. Anything else is still thrown. */
export const orRefused = (work: Promise<ApplyResult>): Promise<ApplyResult> => work.catch((error: unknown) => {
  if (error instanceof Refused) return { status: "failed", reason: error.message };
  throw error;
});

type Say = { avoid: (food: string) => string; blocked: (food: string) => string;
  unknown: (food: string) => string; offline: string };
const SAVING: Say = {
  avoid: onAvoid,
  blocked: (food) => `${food} goes against your food rules now, so nothing was saved.`,
  unknown: (food) => `I can’t check ${food} against your food rules, so nothing was saved.`,
  offline: REFUSED.offline,
};
const undoing = (slot: SlotId): Say => {
  const left = `so Undo left ${mealName(slot)} alone.`;
  return {
    avoid: (food) => `${food} is on your Avoid list now, ${left}`,
    blocked: (food) => `${food} goes against your food rules now, ${left}`,
    unknown: (food) => `I can’t check ${food} against your food rules, ${left}`,
    offline: `I can’t check your food rules right now, ${left} Connect and try again.`,
  };
};

/** Two watermarks of this phone (lib/foods/rules-epoch.ts). `seen`: the server's rules, once they were last
 *  read. `epoch`: the rules changed here, just before that read, which answers for every earlier change. */
type Evidence = { set: ReadonlySet<string>; state: RulesState; sameRules: boolean; seen: number; epoch: number };

const sameState = (a: RulesState, b: RulesState): boolean =>
  sameRulesToken(a.token, b.token) && a.ruleBoundaryAt === b.ruleBoundaryAt;

/** Read foods stop counting when their set is revoked and when the next dated rule starts. */
const stillGood = (set: ReadonlySet<string>, state: RulesState): boolean =>
  !(isVerifiedEligibleSet(set) && set.revoked) && Date.now() < (state.ruleBoundaryAt ?? Infinity);

/**
 * The verified foods and the rules of now, asked in each date's own turn; null when they cannot be
 * read or the rules keep moving. The foods count only when the server's rules were the same before
 * and after they were read (JG-017); a series reads them again only once the rules moved.
 * `appliedUnder`: the rules an Undo's action was applied under, or "unstamped" for a skip that kept
 * none.
 */
export function evidenceFor(h: AccountHandle, appliedUnder: RulesStamp | "unstamped" | null): () => Promise<Evidence | null> {
  let held: { set: ReadonlySet<string>; state: RulesState } | null = null;
  let epoch = foodRulesEpoch();
  const rules = async (): Promise<RulesState | null> => {
    epoch = foodRulesEpoch();
    const state = await readRules(h);
    assertCurrent(h);
    return state;
  };
  const evidence = (set: ReadonlySet<string>, state: RulesState): Evidence => ({ set, state, epoch, seen: recipeVerdictEpoch(),
    sameRules: appliedUnder === "unstamped" || (appliedUnder !== null && rulesRefusal(appliedUnder, state) === null) });
  return async () => {
    let before = await rules();
    // A server that names no next rule date cannot vouch for foods read earlier.
    if (held && before?.ruleBoundaryAt !== undefined && sameState(held.state, before)
      && stillGood(held.set, before)) return evidence(held.set, before);
    for (let reads = 0; before !== null && reads < 2; reads += 1) {
      const set = await withinBudget(loadEligibleLocalFoodIds(h, getFoods()).catch((error: unknown) => {
        rethrowAccountChanged(error);
        return null;
      }), "prefs", null);
      assertCurrent(h);
      if (set === null || set.offlineCopy) return null;
      const after = await rules();
      if (after !== null && sameState(before, after) && stillGood(set, after)) {
        held = { set, state: after };
        return evidence(set, after);
      }
      before = after;
    }
    return null;
  };
}

/**
 * The recipes the person accepted for the date, which lie over the day on Today only; null: not
 * known. The whole read is bounded, its body too: it runs while the date's queue waits.
 */
async function acceptedRecipes(h: AccountHandle, date: string): Promise<DayFacts["recipes"] | null> {
  const rows = await withinBudget(loadAcceptedRecipeSelections(date, date).catch((error: unknown) => {
    if (error instanceof AccountChanged) throw error;
    // 404: recipes are not on for this account (lib/server/recipe-access.ts).
    return error instanceof Error && error.cause === 404 ? [] : null;
  }), "prefs", null);
  assertCurrent(h);
  return rows;
}

/** Whether one of them is what Today shows for this slot. */
function recipeLiesOver(rows: DayFacts["recipes"], date: string, slot: SlotId): boolean {
  const store = loadStore();
  return withAcceptedRecipeSelections(store, rows).days[date]?.itemOverrides?.[slot]
    !== store.days[date]?.itemOverrides?.[slot];
}

export type PlanEdit = {
  /** What the slot shows afterwards: these lines, the plan's own meal, or just what it shows now. */
  shows: FoodComponent[] | "plan" | "same";
  /** The override itself when it may be an accepted recipe, which its ingredients decide. */
  recipe?: SlotOverride | null;
  /** The lines whose food the turn judged, so `recheck` and the answer's stamp speak for them. */
  judged?: readonly FoodComponent[];
  write: (opts: PlanWriteOpts) => Promise<StoredDay>;
};

const shownLines = (override: SlotOverride | null | undefined, planned: FoodComponent[]): FoodComponent[] =>
  isSkipped(override ?? undefined) ? [] : componentsForSlot(planned, override ?? undefined);

const isRecipe = (override: SlotOverride | null | undefined): override is SlotOverride =>
  override?.baseMealId?.startsWith("recipe:") === true;

const sameWords = (a: string, b: string): boolean =>
  [a, b].map((text) => text.trim().toLowerCase().replace(/\s+/g, " ")).every((text, _i, both) => text === both[0]);

/** Why this phone's Avoid marks keep a recipe away, or null. One that names no ingredients cannot be checked. */
function recipeOnAvoid(recipe: SlotOverride, title: string, say: Say): string | null {
  const avoids = localAvoids(getFoods());
  if (!avoids.families.size && !avoids.ids.size) return null;
  if (!recipe.ruleIngredients?.length) return say.unknown(title);
  const name = avoidedLine(recipe.ruleIngredients.map((ingredient) => ({ name: ingredient })), avoids);
  return name ? say.avoid(name) : null;
}

/**
 * Why one line, or the recipe it stands for, may not go on the meal, or null. Read at the write
 * itself: a rule changed on this phone meanwhile leaves no usable view, and then nothing passes.
 */
function ruleRefusal(line: FoodComponent, recipe: SlotOverride | null, { set, sameRules }: Evidence, say: Say): string | null {
  const foods = getFoods();
  const view = currentEligibleView(foods, loadStore().settings, set);
  const open = openWorldOf(set);
  const pool = open && Object.values(livePool(open, foods));
  const mark = recipe ? recipeRuleMark(recipe, foods, view)
    : componentRuleMark(line, foods, view, pool);
  if (mark?.verdict === "blocked") return say.blocked(line.name);
  // A cleared food speaks for its own name only, not for its whole family (JG-018): "Shrimp, cooked"
  // says nothing about "Shrimp, breaded".
  if (!mark && !recipe && !sameRules && ![...Object.values(foods).filter((food) => view?.ids.has(food.id)), ...pool ?? []]
    .some((food) => sameWords(food.name, line.name))) return say.unknown(line.name);
  // A blocked verdict too old to count reads as unknown (JA-014): never a reason to let it back.
  const passes = sameRules && view && recipe?.ruleMark?.verdict !== "blocked";
  return mark && !passes ? say.unknown(line.name) : null;
}

/** A deleted meal's slot, which `slotContext` does not find: it shows nothing now. */
function hiddenSlot(date: string, slot: SlotId): SlotContext {
  const previous = loadStore().days[date]?.itemOverrides?.[slot] ?? null;
  return { baseMealId: previous?.baseMealId ?? null, components: [], planned: [], previous };
}

export async function writeSlot(input: {
  account: AccountHandle; date: string; slot: SlotId;
  mode: "save" | "undo";
  /** The foods the action names, asked again in this turn; set by the dispatcher. */
  recheck?: () => Promise<void>;
  /** The stamp the named foods were judged under. Without one they are checked like any other line. */
  rules?: RulesStamp | null;
  evidence: () => Promise<Evidence | null>;
  /** For a write that may bring back a deleted meal, which the day itself does not show. */
  hidden?: true;
  /** For an edit of single lines, which must see the lines of a meal the plan makes. */
  lines?: true;
  edit: (now: SlotContext) => PlanEdit;
}): Promise<StoredDay> {
  const { account: h, date, slot, rules: stamp } = input;
  const say = input.mode === "undo" ? undoing(slot) : SAVING;
  return serializePlanDay(date, async () => {
    assertCurrent(h);
    // Before `recheck`, so the rules are the last thing asked about a meal of the person's own.
    const recipes = input.lines ? await acceptedRecipes(h, date) : null;
    const askedAt = foodRulesEpoch();
    await input.recheck?.();
    assertCurrent(h);
    let now = slotContext(date, slot) ?? (input.hidden ? hiddenSlot(date, slot) : null);
    if (!now) throw new Refused(`No ${mealName(slot)} was found on ${date}.`);
    let evidence: Evidence | null = null;
    if (input.lines) {
      if (recipes && recipeLiesOver(recipes, date, slot)) {
        throw new Refused(`${mealName(slot)} is a recipe you planned, so I left it as it is. Change it on the meal card.`);
      }
      if (now.previous === null || now.previous.followPlan) {
        evidence = recipes && await input.evidence();
        if (recipes === null || evidence === null) throw new Refused(say.offline);
        now = slotContext(date, slot, { eligible: evidence.set, recipes }) ?? now;
      }
    }
    const { shows, recipe, judged = [], write } = input.edit(now);
    const fresh = shows === "same" ? [] : newLines(shownLines(now.previous, now.planned), shows === "plan" ? now.planned : shows);
    const avoided = () => {
      const held = fresh.find(({ line }) => nameOnAvoid(h, line.name));
      const refusal = held ? say.avoid(held.line.name)
        : fresh.length > 0 && isRecipe(recipe) ? recipeOnAvoid(recipe, fresh[0].line.name, say) : null;
      if (refusal) throw new Refused(refusal);
    };
    avoided(); // needs no network, so it also answers offline
    const asks = shows === "plan" ? []
      : fresh.filter(({ line, more }) => more && !(stamp && judged.includes(line))).map(({ line }) => line);
    if (asks.length > 0) evidence ??= await input.evidence();
    if (asks.length > 0 && evidence === null) throw new Refused(say.offline);
    const judgedUnder = judged.length > 0 ? stamp : null;
    const moved = judgedUnder && evidence && rulesRefusal(judgedUnder, evidence.state);
    if (moved) throw new Refused(moved);
    const was = slotState(now.previous);
    return write({ account: h, held: true, guard: (day) => {
      if (slotState(day?.itemOverrides?.[slot]) !== was) {
        throw new Refused(`${mealName(slot)} changed just now, so nothing was saved. Try again.`);
      }
      avoided();
      // Newer rules reached this phone, a rule was changed on it, or a dated one started, since the
      // rules were last read. A change made here may not have a newer token yet.
      if (judgedUnder && (pastBoundary(judgedUnder) || !isNewestRulesToken(judgedUnder, h.userId)
        || foodRulesEpoch() !== (evidence?.epoch ?? askedAt))) {
        throw new Refused(REFUSED.stale);
      }
      if (evidence && (evidence.seen !== recipeVerdictEpoch() || evidence.epoch !== foodRulesEpoch()
        || !stillGood(evidence.set, evidence.state))) {
        throw new Refused(say.offline);
      }
      for (const line of asks) {
        const refusal = evidence && ruleRefusal(line, isRecipe(recipe) ? recipe : null, evidence, say);
        if (refusal) throw new Refused(refusal);
      }
    } });
  });
}

/**
 * Asked before the server performs an Undo, which then needs no second answer from this phone: why
 * a meal it would bring back may not come back, or null. This phone's Avoid marks only; the server
 * checks the rules itself (lib/server/coach-undo-avoid.ts).
 */
export function undoRefusal(h: AccountHandle, token: UndoToken): string | null {
  const back = token.kind === "skip_slot" || token.kind === "restore_slot" ? [token]
    : token.kind !== "set_slot_meal" ? [] : "dates" in token ? token.dates : [token];
  for (const { date, slot, previous } of back) {
    const planned = slotContext(date, slot)?.planned ?? [];
    const now = shownLines(loadStore().days[date]?.itemOverrides?.[slot], planned);
    const fresh = newLines(now, shownLines(previous, planned));
    const held = fresh.find(({ line }) => nameOnAvoid(h, line.name));
    const refusal = held ? undoing(slot).avoid(held.line.name)
      : fresh.length > 0 && isRecipe(previous) ? recipeOnAvoid(previous, fresh[0].line.name, undoing(slot)) : null;
    if (refusal) return refusal;
  }
  return null;
}
