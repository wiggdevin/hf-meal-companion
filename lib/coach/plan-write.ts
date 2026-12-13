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
 *    the rules moved. Any other line needs the account's verified foods (lib/foods/rule-marks.ts).
 *    Rules that cannot be read refuse;
 *  - an Undo under the very rules its action was applied under may bring back a line those foods
 *    say nothing about: the line was on the meal a moment ago under the same rules. A skip keeps no
 *    record of its rules, and it took the meal away without judging it, so its Undo does the same
 *    (JG-016). A line they say is blocked stays away, and so does a recipe last marked blocked.
 * Taking a food away needs no check and works offline, and so does a meal that follows the plan
 * again: the planner only uses admitted foods.
 */
import { mealName, slotContext, type ApplyResult, type SlotContext, type UndoToken } from "@/lib/coach/apply-shared";
import { nameOnAvoid } from "@/lib/coach/avoid-now";
import { newLines } from "@/lib/coach/line-diff";
import { onAvoid, REFUSED, rulesRefusal } from "@/lib/coach/plan-food-recheck";
import { assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { withinBudget } from "@/lib/fetch-with-deadline";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { componentRuleMark, currentEligibleView, openWorldOf, recipeRuleMark } from "@/lib/foods/rule-marks";
import type { RulesStamp } from "@/lib/foods/world/rules-stamp";
import { readRulesState } from "@/lib/foods/world/rules-version-client";
import { livePool } from "@/lib/meals/open-world";
import { componentsForSlot } from "@/lib/plan/slot-override";
import { slotState } from "@/lib/plan/override-state";
import { isSkipped } from "@/lib/plan/skip-override";
import type { PlanWriteOpts } from "@/lib/plan-day-client";
import { getFoods, loadStore } from "@/lib/store";
import { serializePlanDay } from "@/lib/sync/plan-day-queue";
import type { FoodComponent, SlotId, SlotOverride, StoredDay } from "@/lib/types";

/*
 * What it does not see (register: JG-002, open). It only adds refusals to the write it guards:
 *  - the verified foods and the rules version are two reads, and one action reuses them on every
 *    date, so a rule saved on another device between them, or while a later date waits, is missed;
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

type Evidence = { set: ReadonlySet<string>; sameRules: boolean };

/**
 * The rules of now, read at most once for one action; null when they cannot be read. `appliedUnder`:
 * the rules an Undo's action was applied under, or "unstamped" for a skip that kept none.
 */
export function evidenceOnce(h: AccountHandle, appliedUnder: RulesStamp | "unstamped" | null): () => Promise<Evidence | null> {
  let read: Promise<Evidence | null> | null = null;
  const load = async (): Promise<Evidence | null> => {
    const set = await withinBudget(loadEligibleLocalFoodIds(h, getFoods()).catch((error: unknown) => {
      rethrowAccountChanged(error);
      return null;
    }), "prefs", null);
    // After the foods, never before: offline they can be a copy of up to 7 days old.
    const now = set === null ? null : await readRulesState(h);
    assertCurrent(h);
    return set === null || now === null ? null
      : { set, sameRules: appliedUnder === "unstamped"
        || (appliedUnder !== null && rulesRefusal(appliedUnder, now) === null) };
  };
  return () => read ??= load();
}

export type PlanEdit = {
  /** What the slot shows afterwards: these lines, the plan's own meal, or just what it shows now. */
  shows: FoodComponent[] | "plan" | "same";
  /** The override itself when it may be an accepted recipe, which its ingredients decide. */
  recipe?: SlotOverride | null;
  /** The lines whose food the turn judged, so `recheck` speaks for them. */
  judged?: readonly FoodComponent[];
  write: (opts: PlanWriteOpts) => Promise<StoredDay>;
};

const shownLines = (override: SlotOverride | null | undefined, planned: FoodComponent[]): FoodComponent[] =>
  isSkipped(override ?? undefined) ? [] : componentsForSlot(planned, override ?? undefined);

const isRecipe = (override: SlotOverride | null | undefined): override is SlotOverride =>
  override?.baseMealId?.startsWith("recipe:") === true;

/**
 * Why one line, or the recipe it stands for, may not go on the meal, or null. Read at the write
 * itself: a rule changed on this phone meanwhile leaves no usable view, and then nothing passes.
 */
function ruleRefusal(line: FoodComponent, recipe: SlotOverride | null, { set, sameRules }: Evidence, say: Say): string | null {
  const foods = getFoods();
  const view = currentEligibleView(foods, loadStore().settings, set);
  const open = openWorldOf(set);
  const mark = recipe ? recipeRuleMark(recipe, foods, view)
    : componentRuleMark(line, foods, view, open && Object.values(livePool(open, foods)));
  if (mark?.verdict === "blocked") return say.blocked(line.name);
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
  evidence: () => Promise<Evidence | null>;
  /** For a write that may bring back a deleted meal, which the day itself does not show. */
  hidden?: true;
  edit: (now: SlotContext) => PlanEdit;
}): Promise<StoredDay> {
  const { account: h, date, slot } = input;
  const say = input.mode === "undo" ? undoing(slot) : SAVING;
  return serializePlanDay(date, async () => {
    assertCurrent(h);
    await input.recheck?.();
    assertCurrent(h);
    const now = slotContext(date, slot) ?? (input.hidden ? hiddenSlot(date, slot) : null);
    if (!now) throw new Refused(`No ${mealName(slot)} was found on ${date}.`);
    const { shows, recipe, judged = [], write } = input.edit(now);
    const fresh = shows === "same" ? [] : newLines(shownLines(now.previous, now.planned), shows === "plan" ? now.planned : shows);
    const avoided = () => {
      const held = fresh.find(({ line }) => nameOnAvoid(h, line.name));
      if (held) throw new Refused(say.avoid(held.line.name));
    };
    avoided(); // needs no network, so it also answers offline
    const asks = shows === "plan" ? []
      : fresh.filter(({ line, more }) => more && !judged.includes(line)).map(({ line }) => line);
    const evidence = asks.length === 0 ? null : await input.evidence();
    if (asks.length > 0 && evidence === null) throw new Refused(say.offline);
    const was = slotState(now.previous);
    return write({ account: h, held: true, guard: (day) => {
      if (slotState(day?.itemOverrides?.[slot]) !== was) {
        throw new Refused(`${mealName(slot)} changed just now, so nothing was saved. Try again.`);
      }
      avoided();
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
    const held = newLines(now, shownLines(previous, planned)).find(({ line }) => nameOnAvoid(h, line.name));
    if (held) return undoing(slot).avoid(held.line.name);
  }
  return null;
}
