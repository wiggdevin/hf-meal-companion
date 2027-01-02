"use client";
/** Puts a recipe on this week's shopping list: one row for each food, with its amount. Loaded when somebody asks for it. */
import { AccountChanged, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { addManualShoppingLine, createShoppingPeriod, getShoppingPeriod, listPantry, listShoppingPeriods, patchShoppingLine } from "@/lib/shopping-client";
import { shoppingChanged } from "@/lib/shopping/changed";
import { defaultShoppingDraft } from "@/lib/shopping/contracts";
import { currentShoppingPeriod } from "@/lib/shopping/current";
import { askedOn, matchOf, recipeNeeds, withNeed, type RecipeItem, type RecipeNeed, type RecipeOf } from "@/lib/shopping/recipe-lines";
import { usesMetric } from "@/lib/shopping/week/foods";
import { homeStock } from "@/lib/shopping/week/home-stock";
import { shopRows, type ShopRow } from "@/lib/shopping/week/rows";
import { loadStore } from "@/lib/store";

/** The foods by name. `more`: it was on the list, and the amount went up. `already`: from this recipe. `check`: the row has an amount that is not the app's to change. */
export type RecipeOnList = Record<"added" | "more" | "already" | "check" | "home" | "failed", string[]>;
/** One add with its retries. A write whose answer got lost is not made a second time: a new row keeps its request id, and a food keeps how much of it was asked for. */
export type RecipeJob = { ids: Map<string, string>; upTo: Map<string, { qty: number; to: "added" | "more" }> };
export const newRecipeJob = (): RecipeJob => ({ ids: new Map(), upTo: new Map() });
export type RecipeAsk = {
  recipe: RecipeOf & { servings: number }; items: readonly RecipeItem[]; servings: number;
  /** Also when the recipe is on the list already. `only`: these foods, when the others are done. */
  again: boolean; only?: readonly string[]; job: RecipeJob; today: string; timezone: string;
  /** False when the foods may not go on the list any more. It is asked just before each write. */
  allowed: () => boolean;
};
/** The server takes 60 rows a minute from one account. */
const AT_ONCE = 5;

/** Null when `allowed` said no before anything was written. After that, what is left counts as failed. It throws when the list or the kitchen cannot be read: half a list cannot say what is on it. */
export async function putRecipeOnList(account: AccountHandle, ask: RecipeAsk): Promise<RecipeOnList | null> {
  const { recipe, today, job } = ask, metric = usesMetric(loadStore().settings);
  const [periods, pantry] = await Promise.all([listShoppingPeriods(today, today, account), listPantry()]);
  const found = currentShoppingPeriod(periods, today), snapshot = found ? await getShoppingPeriod(found.id, account) : null;
  if (snapshot?.readComplete === false) throw new Error("partial list");
  assertCurrent(account);
  if (!ask.allowed()) return null;
  const out: RecipeOnList = { added: [], more: [], already: [], check: [], home: [], failed: [] };
  // The rows as the shopping page shows them: of a month's list only this week's part.
  const rows = snapshot ? shopRows(snapshot.period, snapshot.lines, snapshot.purchaseWindows ?? [], today) : [];
  const jobs: { name: string; to: "added" | "more"; run: (periodId: string) => Promise<unknown> }[] = [];
  const add = (need: RecipeNeed, periodId: string) => {
    const extra = { note: need.note, identity: need.identity, suggested: true, sources: need.sources }, key = JSON.stringify([periodId, need.name, extra]);
    const id = job.ids.get(key) ?? crypto.randomUUID();
    job.ids.set(key, id);
    return addManualShoppingLine(periodId, need.name, id, account, extra);
  };
  const needs = recipeNeeds(recipe, ask.items, ask.servings / recipe.servings, homeStock(pantry, today), metric, today), here = (l: ShopRow) => l.sources.some((s) => s.recipeId === recipe.recipeId);
  // A list of somebody else does not say what a food is for. When every food of the recipe is on it, the ticked ones are this recipe's.
  const whole = found?.shared === "theirs" && needs.every((n) => n.inKitchen || rows.some((l) => matchOf(l.name, n) === "food"));
  for (const need of needs) {
    if (ask.only && !ask.only.includes(need.name)) continue;
    const say = (where: keyof RecipeOnList) => { out[where] = [...out[where], need.name]; };
    const its = rows.filter((l) => matchOf(l.name, need) === "food"), open = its.filter((l) => !l.checked), upTo = job.upTo.get(need.key);
    if (upTo && open.some((l) => askedOn(l, need) >= upTo.qty)) { say(upTo.to); continue; }
    // One that is in the cart counts too: it is bought.
    if (!ask.again && (its.some(here) || (whole && its.length > 0 && !open.length))) { say("already"); continue; }
    // "Milk" may be the oat milk that the recipe wants. Only the person knows. The recipe's own whole milk is not.
    const other = (l: ShopRow) => here(l) || needs.some((n) => n !== need && matchOf(l.name, n) === "food");
    if (!open.length && rows.some((l) => !l.checked && matchOf(l.name, need) === "family" && !other(l))) { say("check"); continue; }
    if (!open.length && need.inKitchen) { say("home"); continue; }
    // The recipe's own row first. One that is not the app's to change can stand beside it.
    const [row, grown] = [...open.filter(here), ...open].map((l) => [l, withNeed(l, need, metric)] as const).find(([, more]) => more) ?? [];
    if (open.length && !grown) { say("check"); continue; }
    const to = grown ? "more" : "added";
    job.upTo.set(need.key, { qty: askedOn(grown ?? need, need), to });
    jobs[jobs.length] = { name: need.name, to, run: row && grown ? () => patchShoppingLine(row, grown, account) : (periodId) => add(need, periodId) };
  }
  if (!jobs.length) return out;
  const periodId = found?.id ?? (await createShoppingPeriod(defaultShoppingDraft(today, ask.timezone), crypto.randomUUID(), account)).id;
  // The new list is there, with nothing on it.
  if (!ask.allowed()) { if (!found) shoppingChanged(); return null; }
  const queue = [...jobs], done = new Map<string, boolean>();
  let gone: AccountChanged | null = null;
  const work = async () => {
    for (let next = queue.shift(); next && !gone && ask.allowed(); next = queue.shift()) {
      try { await next.run(periodId); done.set(next.name, true); } catch (cause) { if (cause instanceof AccountChanged) gone = cause; done.set(next.name, false); }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  if (gone) throw gone;
  shoppingChanged();
  for (const { name, to } of jobs) { const where = done.get(name) ? to : "failed"; out[where] = [...out[where], name]; }
  return out;
}
