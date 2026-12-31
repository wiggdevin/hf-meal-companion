"use client";
/** Makes the shopping list from the plan, with the reads, the food rules and the save that "Plan my week" on the Shop page uses. */
import type { CoachAction } from "@/lib/coach/actions";
import { acrossTabs } from "@/lib/coach/action-lock";
import { dateInZone, type AlreadyDone, type ApplyContext, type ApplyResult, type UndoOutcome, type UndoToken } from "@/lib/coach/apply-shared";
import { SHOPPING_UNAVAILABLE_REASON } from "@/lib/coach/apply-shopping";
import { accountHandle, accountKey, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { recipeAccessForCurrentAccount } from "@/lib/recipe-access-client";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { todayIso } from "@/lib/settings/date";
import { addManualShoppingLine, createShoppingPeriod, deleteShoppingLine, getShoppingPeriod, listShoppingPeriods, shoppingAnswerStatus } from "@/lib/shopping-client";
import { currentShoppingPeriod } from "@/lib/shopping/current";
import type { ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import { newShoppingDraft } from "@/lib/shopping/week/draft";
import { weekFoods, weekNote, type WeekFood, type WeekFoods } from "@/lib/shopping/week/foods";
import { newSaveJob, saveRunning, saveWeek, trackSave } from "@/lib/shopping/week/save";

type Action = Extract<CoachAction, { kind: "build_shopping_list" }>;
type Token = Extract<UndoToken, { kind: "build_shopping_list" }>;
const AT_ONCE = 5, NAMED = 5;
const fail = (reason: string): ApplyResult => ({ status: "failed", reason });
const foods = (n: number) => (n === 1 ? "1 food" : `${n} foods`), nextDays = (days: number) => (days === 1 ? "today" : `the next ${days} days`);
/** "Eggs, Rice, Oats and 12 more" */
function some(names: readonly string[]): string {
  const shown = names.length > NAMED + 1 ? names.slice(0, NAMED) : names, rest = names.length - shown.length;
  return rest ? `${shown.join(", ")} and ${rest} more` : shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}
const them = (n: number) => (n === 1 ? "it" : "them");

async function openList(h: AccountHandle, today: string): Promise<{ period: ShoppingPeriod | null; lines: ShoppingLine[] }> {
  const period = currentShoppingPeriod(await listShoppingPeriods(today, today, h), today);
  if (!period) return { period: null, lines: [] };
  const list = await getShoppingPeriod(period.id, h);
  assertCurrent(h);
  if (!list.period || list.readComplete === false) throw new Error("partial list");
  return { period, lines: list.lines };
}
/** The foods of these days, under the rules of this moment. They are read again when the rules changed meanwhile, and `null` when they do not hold still. */
async function foodsFor(h: AccountHandle, today: string, days: number, people: number, listed: readonly string[]): Promise<WeekFoods | null> {
  const { readWeek } = await import("@/lib/shopping/week/load");
  for (let round = 0; round < 2; round += 1) {
    const known = await readWeek(h, today), parts = await known.parts(days);
    if (await known.holds()) return weekFoods({ parts, liked: known.liked, avoid: known.avoid, pantry: known.pantry, listed, people, metric: known.metric });
  }
  return null;
}

function said({ foods: all, from, leftOut }: WeekFoods, added: readonly string[], failed: readonly string[], days: number): string[] {
  const names = (rows: readonly WeekFood[]) => rows.map((f) => f.name), open = all.filter((f) => !f.onList);
  const listed = all.length - open.length, home = names(open.filter((f) => f.inKitchen)), unsure = names(open.filter((f) => !f.inKitchen && f.mark !== null));
  return [
    ...(added.length ? [`${foods(added.length)} ${from === "plan" ? `for ${nextDays(days)}` : "to start with"}: ${some(added)}.`] : []),
    ...(from === "plan" ? [] : [`Your plan has no meals to shop for, so I looked at foods that ${from === "likes" ? "you like" : "suit your food rules"}.`]),
    ...(failed.length ? [`${some(failed)} did not save. Ask me again to add ${them(failed.length)}.`] : []),
    ...(listed ? [`${foods(listed)} ${listed === 1 ? "was" : "were"} on your list already.`] : []),
    ...(home.length ? [`You have ${some(home)} at home, so I left ${them(home.length)} off. Check that it is enough.`] : []),
    ...(unsure.length ? [`I could not check ${some(unsure)} against your food rules, so I left ${them(unsure.length)} off. You can add ${them(unsure.length)} on the Shop page.`] : []),
    ...(leftOut ? [`${foods(leftOut)} that your food rules exclude ${leftOut === 1 ? "is" : "are"} not on it.`] : []),
  ];
}

export async function applyBuildList(action: Action, ctx: ApplyContext): Promise<ApplyResult | AlreadyDone> {
  const h = ctx.account ?? accountHandle();
  if (!await recipeAccessForCurrentAccount(h)) return fail(SHOPPING_UNAVAILABLE_REASON);
  if (navigator.onLine === false) return fail("You are offline, so nothing changed. Try again when you are connected.");
  return acrossTabs(accountKey(h, "coach-shopping:lock"), async () => {
    // The Shop page can still be saving, and it waits for this in the same way: no food goes on the list twice.
    for (let other = saveRunning(h.userId); other; other = saveRunning(h.userId)) await other;
    assertCurrent(h);
    return trackSave(h.userId, build(action, h, dateInZone(ctx.now ?? new Date(), ctx.tz) ?? todayIso()));
  });
}
async function build({ days, people }: Action, h: AccountHandle, today: string): Promise<ApplyResult | AlreadyDone> {
  const list = await openList(h, today).catch((e: unknown) => { rethrowAccountChanged(e); return null; });
  if (!list) return fail("Your shopping list did not load, so nothing changed. Try again.");
  const { period, lines } = list, eaters = people ?? period?.people ?? 1;
  const week = await foodsFor(h, today, days, eaters, lines.map((l) => l.name)).catch((e: unknown) => { rethrowAccountChanged(e); return undefined; });
  assertCurrent(h);
  if (week === undefined) return fail("I could not read your plan with your food rules just now, so nothing changed. Try again.");
  if (week === null) return fail("Your food rules changed just now, so nothing changed. Try again.");
  if (!week.foods.length) return fail("Your plan has no meals to shop for, and I found no foods that you like yet. Plan a meal first.");
  const picks = week.foods.filter((f) => f.ticked).map((f) => ({ name: f.name, note: weekNote(f), suggested: true, identity: f.identity }));
  if (!picks.length) return { status: "applied", notices: [`Nothing to add for ${nextDays(days)}.`, ...said(week, [], [], days)] };

  const made: ShoppingLine[] = [], job = newSaveJob(period?.id ?? null);
  const add: typeof addManualShoppingLine = async (...args) => { const line = await addManualShoppingLine(...args); made.push(line); return line; };
  const saved = await saveWeek({ account: h, job, picks, storePlaceId: null, ports: { create: createShoppingPeriod, add },
    draft: { ...newShoppingDraft(), startDate: today, endDate: addDays(today, days - 1), people: eaters } }).catch((e: unknown) => { rethrowAccountChanged(e); return null; });
  let failed = saved?.failed.map((p) => p.name) ?? picks.filter((p) => !job.done.has(p.name)).map((p) => p.name);
  if (failed.length && job.periodId) {
    // An answer can get lost after the food was saved, so the list says what became of the others.
    const before = new Set([...lines, ...made].map((l) => l.id)), now = await getShoppingPeriod(job.periodId, h).catch((e: unknown) => { rethrowAccountChanged(e); return null; });
    const landed = (now?.lines ?? []).filter((l) => !before.has(l.id) && failed.includes(l.name));
    made.push(...landed); failed = failed.filter((name) => !landed.some((l) => l.name === name));
  }
  assertCurrent(h);
  if (!made.length || !job.periodId) return fail("Your list did not save. Check your connection, and try again. Nothing is added twice.");
  const order = new Map(picks.map((p, i) => [p.name, i])), rows = [...made].sort((a, b) => (order.get(a.name) ?? 0) - (order.get(b.name) ?? 0));
  return { status: "applied", token: { kind: "build_shopping_list", periodId: job.periodId, lines: rows.map(({ id, name, revision }) => ({ id, name, revision })) },
    notices: said(week, rows.map((l) => l.name), failed, days) };
}

/** Takes off what the coach put there. A line that they ticked or changed since is theirs. */
export async function undoBuildList({ periodId, lines }: Token, account: AccountHandle = accountHandle()): Promise<UndoOutcome> {
  return acrossTabs(accountKey(account, "coach-shopping:lock"), async () => {
    const list = await getShoppingPeriod(periodId, account).catch((e: unknown) => { if (shoppingAnswerStatus(e) === 404) return null; throw e; });
    assertCurrent(account);
    if (!list?.period) return undefined;
    if (list.readComplete === false) throw new Error("Your shopping list did not load. Try Undo again.");
    const now = new Map(list.lines.map((l) => [l.id, l])), there = lines.flatMap((l) => { const line = now.get(l.id); return line ? [{ line, same: line.revision === l.revision }] : []; });
    const mine = there.filter((t) => t.same).map((t) => t.line), changed = there.filter((t) => !t.same).map((t) => t.line.name), left: string[] = [];
    for (let i = 0; i < mine.length; i += AT_ONCE) {
      const part = mine.slice(i, i + AT_ONCE), gone = await Promise.allSettled(part.map((line) => deleteShoppingLine(line, account)));
      gone.forEach((r, at) => { if (r.status === "rejected") { rethrowAccountChanged(r.reason); if (shoppingAnswerStatus(r.reason) !== 404) left.push(part[at].name); } });
    }
    if (left.length) throw new Error(`${some(left)} did not go. Try Undo again.`);
    return changed.length ? { note: `You changed ${some(changed)} since, so ${changed.length === 1 ? "it stays" : "they stay"} on your list.` } : undefined;
  });
}
