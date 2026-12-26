"use client";
/** Reads what Today shows for a date, for the coach turn about to be sent. */
import type { DayFacts } from "@/lib/coach/apply-shared";
import { shownDayFrom, type ShownDay } from "@/lib/coach/shown-day";
import { assertCurrent, isCurrent, type AccountHandle } from "@/lib/device/account";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import { resolveDay } from "@/lib/resolve";
import { getFoods, loadStore } from "@/lib/store";
import { todayResolveInputs } from "@/lib/today/resolve-inputs";

/** The question never waits longer than this for the plates: less when an earlier question of the day has read them. */
const FIRST_WAIT_MS = 1_000, NEXT_WAIT_MS = 300;
let held: { account: AccountHandle; date: string; facts: DayFacts } | null = null;

async function readFacts(account: AccountHandle, date: string): Promise<void> {
  const [eligible, recipes] = await Promise.all([
    loadEligibleLocalFoodIds(account, getFoods()),
    // 404 means recipes are off for this account
    loadAcceptedRecipeSelections(date, date).catch((e: unknown) => { if (e instanceof Error && e.cause === 404) return []; throw e; }),
  ]);
  assertCurrent(account);
  held = { account, date, facts: { eligible, recipes } };
}

/** A read that is late or fails leaves the last one of this account and date: the food set withdraws itself when the rules move. */
export async function readShownDay(account: AccountHandle, date: string, waitMs?: number): Promise<ShownDay | undefined> {
  const mine = () => held?.date === date && held.account.userId === account.userId && held.account.epoch === account.epoch;
  const wait = waitMs ?? (mine() ? NEXT_WAIT_MS : FIRST_WAIT_MS);
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([readFacts(account, date).catch(() => undefined), new Promise<void>((done) => { timer = setTimeout(done, wait); })]);
  clearTimeout(timer);
  try {
    if (!held || !mine() || !isCurrent(account)) return undefined;
    const store = loadStore(), { eligible, recipes } = held.facts;
    return shownDayFrom(resolveDay(...todayResolveInputs(store, date, { eligibleFoodIds: eligible, accepted: { date, rows: recipes },
      recipeAccessEnabled: true, ruleReviewReady: store.settings.ruleReviewReady === true }).args));
  } catch { return undefined; }
}
