/** What the coach looks up about shopping: today's list with what is left to buy, the lines that it can change, and what is at home. It writes nothing. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { GroundActionPorts, ShopLine } from "@/lib/coach/actions/spec";
import { kitchenNow as atHomeNow, markedKitchen } from "@/lib/server/at-home";
import { HttpError } from "@/lib/server/auth";
import { recipeAccessEnabled } from "@/lib/server/recipe-access";
import { markShoppingItems } from "@/lib/server/shopping-rule-marks";
import { currentShoppingPeriod } from "@/lib/shopping/current";
import { dateIn, PANTRY_BOX_DAYS, pantryAmountCounts } from "@/lib/shopping/focus";
import { readStock } from "@/lib/shopping/kitchen-typed";
import { getPeriod, listPeriods } from "@/lib/shopping/repository";
import { listName, listSpanDays } from "@/lib/shopping/saved-lists";
import { netGrams } from "@/lib/shopping/shared";
import type { ShoppingLine, ShoppingPeriod, ShoppingPurchaseWindow } from "@/lib/shopping/types";
import { shopRows } from "@/lib/shopping/week/rows";
import type { RuleMark } from "@/lib/types";

const MAX_LINES = 150, MAX_LISTS = 10;
export const SHOPPING_OFF = "Shopping is not set up for this account, so there is no list and no pantry to read.";

const grams = (n: number | null) => n === null ? null : Math.round(n);
const known = (fields: Record<string, unknown>) => Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null && v !== undefined));
const rule = (mark: RuleMark | null) => mark?.reason;
const dates = (p: ShoppingPeriod) => ({ name: listName(p), from: p.startDate, to: p.endDate });
/** The first MAX_LINES rows, and how many more there are. */
const cut = <T>(rows: T[], name: string) => ({ [name]: rows.slice(0, MAX_LINES), ...(rows.length > MAX_LINES ? { [`${name}_left_out`]: rows.length - MAX_LINES } : {}) });

/** A list of four weeks or more is bought week by week on the phone: a planned line then has the tick and the grams of this week. */
function thisWeek(period: ShoppingPeriod, line: ShoppingLine, windows: readonly ShoppingPurchaseWindow[], today: string) {
  if (line.origin !== "plan" || (listSpanDays(period.startDate, period.endDate) ?? 0) < 27) return null;
  const own = windows.filter((w) => w.lineId === line.id).sort((a, b) => a.windowStartDate.localeCompare(b.windowStartDate));
  return own.filter((w) => w.windowStartDate <= today).at(-1) ?? own[0] ?? null;
}

async function listOf(client: SupabaseClient, userId: string, period: ShoppingPeriod, today: string) {
  const { lines, purchaseWindows, readComplete } = await getPeriod(client, userId, period.id);
  if (!readComplete) throw new HttpError(503, "incomplete_list");
  const rows = (await markShoppingItems(client, userId, lines)).map((line) => {
    const week = thisWeek(period, line, purchaseWindows, today), left = netGrams(week ?? line), marked = known({ item: line.name, rule_mark: rule(line.ruleMark) });
    const place = (week?.checked ?? line.checked) ? "ticked_off" : left === 0 ? "covered_at_home" : "to_buy";
    return { place, row: place === "to_buy" ? known({ ...marked, buy_grams: grams(left), week_from: week?.windowStartDate }) : marked };
  });
  const placed = (place: string) => rows.filter((r) => r.place === place).map((r) => r.row);
  return known({ ...dates(period), budget: period.budgetAmount === null ? null : `${period.budgetAmount} ${period.currency ?? ""}`.trim(),
    ...cut(placed("to_buy"), "to_buy"), ...cut(placed("ticked_off"), "ticked_off"), ...(placed("covered_at_home").length ? cut(placed("covered_at_home"), "covered_at_home") : {}) });
}

async function pantryOf(client: SupabaseClient, userId: string, { tz, today }: { tz: string; today: string }) {
  const items = (await markedKitchen(client, userId)).filter((i) => pantryAmountCounts(i.confirmedGrams));
  return cut(items.map((i) => {
    const day = dateIn(i.confirmedAt, tz);
    return known({ item: i.name, grams: i.unsure ? null : grams(i.confirmedGrams), [i.bought ? "bought_on" : "checked_on"]: day, rule_mark: rule(i.ruleMark),
      ...(i.unsure || (listSpanDays(day, today) ?? 0) > PANTRY_BOX_DAYS ? { may_be_used_up: true } : {}) });
  }), "pantry");
}

/** The list of today, or else the next one. */
const shownList = (periods: ShoppingPeriod[], today: string) => {
  const current = currentShoppingPeriod(periods, today), later = periods.filter((p) => p.startDate > today).reverse();
  return { current, later, shown: current ?? later[0] };
};

/** The lines as the Shop page shows them now. A line can have changed on the phone since, so the phone looks again before it writes. */
export async function shopLinesNow(client: SupabaseClient, userId: string, today: string): Promise<{ periodId: string; lines: ShopLine[] } | null> {
  if (!recipeAccessEnabled(userId)) return null;
  const { shown } = shownList(await listPeriods(client, userId, today), today);
  if (!shown) return null;
  const { lines, purchaseWindows, readComplete } = await getPeriod(client, userId, shown.id);
  if (!readComplete) throw new HttpError(503, "incomplete_list");
  return { periodId: shown.id, lines: shopRows(shown, lines, purchaseWindows, today).map((r) => ({ id: r.id, name: r.name, manual: r.origin === "manual", checked: r.checked })) };
}

/** What is at home, and how the kitchen reads what they typed: the same way as when the phone sends it. */
export async function kitchenNow(client: SupabaseClient, userId: string, typed: readonly string[]): ReturnType<NonNullable<GroundActionPorts["kitchen"]>> {
  if (!recipeAccessEnabled(userId)) return null;
  const { foods, refused } = readStock(typed);
  return { rows: (await atHomeNow(client, userId)).map(({ id, name }) => ({ id, name })), foods: foods.map((food) => ({ typed: food.typed, name: food.name, grams: food.grams })), refused: refused.map((row) => row.name) };
}

export async function shoppingNow(client: SupabaseClient, userId: string, clock: { tz: string; today: string }) {
  if (!recipeAccessEnabled(userId)) return { note: SHOPPING_OFF };
  const [periods, pantry] = await Promise.all([listPeriods(client, userId, clock.today), pantryOf(client, userId, clock)]);
  const { current, later, shown } = shownList(periods, clock.today);
  return {
    ...(shown ? { list: await listOf(client, userId, shown, clock.today) } : { list: null }),
    ...(shown && !current ? { list_starts_later: true } : {}),
    ...(later.filter((p) => p !== shown).length ? { later_lists: later.filter((p) => p !== shown).slice(0, MAX_LISTS).map(dates) } : {}),
    ...pantry,
  };
}
