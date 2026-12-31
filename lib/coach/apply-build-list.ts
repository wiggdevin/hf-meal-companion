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
import { shoppingChanged } from "@/lib/shopping/changed";
import { currentShoppingPeriod } from "@/lib/shopping/current";
import { sendTicks } from "@/lib/shopping/offline/ticks";
import type { ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import { newShoppingDraft } from "@/lib/shopping/week/draft";
import { rememberWeek } from "@/lib/shopping/week/follow";
import { listNote, weekFoods, type WeekFood, type WeekFoods } from "@/lib/shopping/week/foods";
import { keepWeek, keptWeek } from "@/lib/shopping/week/memory";
import { shopRows } from "@/lib/shopping/week/rows";
import { newSaveJob, saveRunning, saveWeek, trackSave, type WeekPick } from "@/lib/shopping/week/save";

type Action = Extract<CoachAction, { kind: "build_shopping_list" }>;
type Token = Extract<UndoToken, { kind: "build_shopping_list" }>;
const AT_ONCE = 5, NAMED = 5;
const fail = (reason: string): ApplyResult => ({ status: "failed", reason });
const foods = (n: number) => (n === 1 ? "1 food" : `${n} foods`), nextDays = (days: number) => (days === 1 ? "today" : `the next ${days} days`), eatersOf = (n: number) => (n === 1 ? "1 person" : `${n} people`);
/** "Eggs, Rice, Oats and 12 more" */
function some(all: readonly string[]): string {
  // "Milk, whole" is one food in a row of foods.
  const names = all.map((n) => n.replace(/^([^,]+),\s*(.+)$/, "$1 ($2)")), shown = names.length > NAMED + 1 ? names.slice(0, NAMED) : names, rest = names.length - shown.length;
  return rest ? `${shown.join(", ")} and ${rest} more` : shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}
const them = (n: number) => (n === 1 ? "it" : "them");

type OpenList = { period: ShoppingPeriod | null; lines: ShoppingLine[]; people: number };
/** The list that still runs. A finished one is left as it is, and a new one takes its number of people from the last one, as on the Shop page. */
async function openList(h: AccountHandle, today: string): Promise<OpenList> {
  const [covering, last] = await Promise.all([listShoppingPeriods(today, today, h), listShoppingPeriods(undefined, undefined, h)]);
  const period = currentShoppingPeriod(covering, today), people = period?.people ?? last[0]?.people ?? 1;
  if (!period) return { period: null, lines: [], people };
  const list = await getShoppingPeriod(period.id, h);
  assertCurrent(h);
  if (!list.period || list.readComplete === false) throw new Error("partial list");
  const rows = shopRows(period, list.lines, list.purchaseWindows ?? [], today);
  return rows.length && rows.every((r) => r.checked) ? { period: null, lines: [], people } : { period, lines: list.lines, people };
}
class NoList extends Error {}
/** The foods of these days, under the rules of this moment. They are read again when the rules changed meanwhile, and `null` when they do not hold still.
 * The list is read last: they can add a food to it while the plan is read. `follow`: from here on the list follows these meals, as one of the Shop page does. */
async function foodsFor(h: AccountHandle, today: string, days: number, asked: number | undefined): Promise<{ week: WeekFoods; list: OpenList; metric: boolean; follow: (periodId: string, people: number) => void } | null> {
  const { readWeek } = await import("@/lib/shopping/week/load");
  for (let round = 0; round < 2; round += 1) {
    const known = await readWeek(h, today), parts = await known.parts(days);
    if (!await known.holds()) continue;
    const list = await openList(h, today).catch((e: unknown) => { rethrowAccountChanged(e); throw new NoList(); });
    const follow = (periodId: string, people: number) => keepWeek(h, { ...rememberWeek(parts, people, addDays(today, days - 1), keptWeek(h, periodId)), periodId, stamp: known.stamp() });
    return { list, metric: known.metric, follow, week: weekFoods({ parts, liked: known.liked, avoid: known.avoid, pantry: known.pantry, listed: list.lines.map((l) => l.name), people: asked ?? list.people, metric: known.metric }) };
  }
  return null;
}

function said({ foods: all, leftOut }: WeekFoods, added: readonly string[], failed: string | null, days: number, eaters: number): string[] {
  const names = (rows: readonly WeekFood[]) => rows.map((f) => f.name), open = all.filter((f) => !f.onList);
  const listed = all.length - open.length, home = names(open.filter((f) => f.inKitchen)), unsure = names(open.filter((f) => !f.inKitchen && f.mark !== null));
  return [
    ...(added.length ? [`${foods(added.length)} for ${nextDays(days)}, for ${eatersOf(eaters)}: ${some(added)}.`] : []),
    ...(failed ? [failed] : []),
    ...(listed ? [`${foods(listed)} ${listed === 1 ? "was" : "were"} on your list already.`] : []),
    ...(home.length ? [`You have ${some(home)} at home, so I left ${them(home.length)} off. Check that it is enough.`] : []),
    ...(unsure.length ? [`I could not check ${some(unsure)} against your food rules, so I left ${them(unsure.length)} off. You can add ${them(unsure.length)} on the Shop page.`] : []),
    ...(leftOut ? [`${foods(leftOut)} that your food rules exclude ${leftOut === 1 ? "is" : "are"} not on it.`] : []),
  ];
}

/** Foods that they like are no part of a plan, so they are named and not added. */
function nothingPlanned({ foods: all, from }: WeekFoods, days: number): string[] {
  const names = all.filter((f) => f.ticked).map((f) => f.name);
  return [`Your plan has nothing to put on your list for ${nextDays(days)}, so I added nothing.`,
    names.length ? `${from === "likes" ? `You like ${some(names)}.` : `${some(names)} ${names.length === 1 ? "suits" : "suit"} your food rules.`} Tell me which of them you want on it.` : "Plan a meal first, and then ask me again."];
}
export async function applyBuildList(action: Action, ctx: ApplyContext): Promise<ApplyResult | AlreadyDone> {
  const h = ctx.account ?? accountHandle();
  if (!await recipeAccessForCurrentAccount(h)) return fail(SHOPPING_UNAVAILABLE_REASON);
  if (navigator.onLine === false) return fail("You are offline, so nothing changed. Try again when you are connected.");
  return acrossTabs(accountKey(h, "coach-shopping:lock"), async () => {
    // The Shop page can still be saving, and it waits for this in the same way: no food goes on the list twice.
    for (let other = saveRunning(h.userId); other; other = saveRunning(h.userId)) await other;
    return trackSave(h.userId, build(action, h, dateInZone(ctx.now ?? new Date(), ctx.tz) ?? todayIso()));
  });
}
async function build({ days, people }: Action, h: AccountHandle, today: string): Promise<ApplyResult | AlreadyDone> {
  // A tick that waits on this phone can be the one that finishes the list.
  await sendTicks(h).catch(rethrowAccountChanged);
  assertCurrent(h);
  const read = await foodsFor(h, today, days, people).catch((e: unknown) => { rethrowAccountChanged(e); return e instanceof NoList ? "list" as const : "plan" as const; });
  assertCurrent(h);
  if (read === "list") return fail("Your shopping list did not load, so nothing changed. Try again.");
  if (read === "plan") return fail("I could not read your plan with your food rules just now, so nothing changed. Try again.");
  if (read === null) return fail("Your food rules changed just now, so nothing changed. Try again.");
  const { week, list: { period, lines } } = read, eaters = people ?? read.list.people;
  if (week.from !== "plan") return { status: "applied", notices: nothingPlanned(week, days) };
  const picks = week.foods.filter((f) => f.ticked).map((f): WeekPick => ({ name: f.name, note: listNote(f, read.metric), suggested: true, identity: f.identity, sources: f.sources }));
  if (!picks.length) return { status: "applied", notices: [`Nothing to add for ${nextDays(days)}.`, ...said(week, [], null, days, eaters)] };

  const made: ShoppingLine[] = [], job = newSaveJob(period?.id ?? null);
  const add: typeof addManualShoppingLine = async (...args) => { const line = await addManualShoppingLine(...args); made.push(line); return line; };
  const saved = await saveWeek({ account: h, job, picks, storePlaceId: null, ports: { create: createShoppingPeriod, add },
    draft: { ...newShoppingDraft(), startDate: today, endDate: addDays(today, days - 1), people: eaters } }).catch((e: unknown) => { rethrowAccountChanged(e); return null; });
  if (job.periodId && made.length) read.follow(job.periodId, eaters);
  if (job.periodId) shoppingChanged(job.periodId);
  let failed = saved?.failed ?? picks.filter((p) => !job.done.has(p.name)), known = true;
  if (failed.length && job.periodId) {
    // An answer can get lost after the food was saved, so the list says what became of the others.
    const before = new Set([...lines, ...made].map((l) => l.id)), now = await getShoppingPeriod(job.periodId, h).catch((e: unknown) => { rethrowAccountChanged(e); return null; });
    // A line that they added themselves meanwhile has no amount of ours.
    const landed = (now?.lines ?? []).filter((l) => !before.has(l.id) && l.purchaseConversionStatus === "estimated" && failed.some((p) => p.name === l.name && p.note === (l.note ?? null)));
    known = now !== null && now.readComplete !== false; made.push(...landed); failed = failed.filter((p) => !landed.some((l) => l.name === p.name));
    if (landed.length) read.follow(job.periodId, eaters);
  }
  assertCurrent(h);
  if (!made.length || !job.periodId) {
    return fail(known ? "Your list did not save. Check your connection, and try again. Nothing is added twice." : "I could not see if your list saved. Look at it on the Shop page, and ask me again if foods are missing. Nothing is added twice.");
  }
  const order = new Map(picks.map((p, i) => [p.name, i])), rows = [...made].sort((a, b) => (order.get(a.name) ?? 0) - (order.get(b.name) ?? 0));
  return { status: "applied", token: { kind: "build_shopping_list", periodId: job.periodId, lines: rows.map(({ id, name, revision }) => ({ id, name, revision })) },
    notices: said(week, rows.map((l) => l.name), !failed.length ? null : known ? `${some(failed.map((p) => p.name))} did not save. Ask me again to add ${them(failed.length)}.`
      : `${some(failed.map((p) => p.name))} may not have saved. Look at your list, and ask me again if ${failed.length === 1 ? "it is" : "they are"} missing.`, days, eaters) };
}

/** Takes off what the coach put there. A line that they ticked or changed since is theirs. */
export async function undoBuildList({ periodId, lines }: Token, account: AccountHandle = accountHandle()): Promise<UndoOutcome> {
  return acrossTabs(accountKey(account, "coach-shopping:lock"), async () => {
    await sendTicks(account).catch(rethrowAccountChanged);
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
  }).finally(() => shoppingChanged());
}
