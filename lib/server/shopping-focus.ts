import "server-only";
/** Shopping focus reads and service-role write/undo RPCs (scoped to the session user id). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { isIanaTimeZone } from "@/lib/health/contract";
import type { FocusRanking } from "@/lib/meals/plate";
import { adminClient } from "@/lib/server/admin";
import { readAccountZone, resolveAccountDay } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { dbResult, errMsg, readActivePeriodLines, readRecentPantry, unavailable } from "@/lib/server/plan-shopping-shared";
import { recipeAccessEnabled } from "@/lib/server/recipe-access";
import { currentShoppingPeriod } from "@/lib/shopping/current";
import { dateIn, defaultFocusEnd, focusKeysFrom, focusRankingOn, maxFocusEnd, shoppingFocusActive, type FocusState } from "@/lib/shopping/focus";

export type FocusDay = { date: string; zone: string };
export type FocusWrite = { actionId: string; until: string | null; previous: string | null };
export type FocusUndo = { status: "undone" | "superseded"; until: string | null };
type RpcAnswer = { status?: unknown; actionId?: unknown; until?: unknown; previous?: unknown };
const instantOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);
const focusRpc = async (fn: string, args: Record<string, unknown>, msg: string): Promise<RpcAnswer> =>
  ((await dbResult(adminClient().rpc(fn, args), (e) => unavailable("shopping_focus_unavailable", msg, e))) ?? {}) as RpcAnswer;

export async function focusDay(client: SupabaseClient, userId: string,
  hints: { clientDay?: unknown; requestZone?: unknown }, now: Date): Promise<FocusDay> {
  const stored = await readAccountZone(client, userId);
  const requestZone = isIanaTimeZone(hints.requestZone) ? (hints.requestZone as string) : null;
  const day = resolveAccountDay({ purpose: "shopping-focus", storedZone: stored, requestZone, clientDay: hints.clientDay, now });
  return { date: day.date, zone: stored ?? requestZone ?? "UTC" };
}
export async function getShoppingFocusUntil(client: SupabaseClient, userId: string): Promise<string | null> {
  const { data, error } = await client.from("user_settings").select("shopping_focus_until").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return instantOrNull((data as { shopping_focus_until?: unknown } | null)?.shopping_focus_until);
}
export async function readShoppingFocusState(client: SupabaseClient, userId: string, day: FocusDay, now: Date): Promise<FocusState> {
  const until = await getShoppingFocusUntil(client, userId);
  if (!shoppingFocusActive(until, now)) return { until, keys: [] };
  const [{ periods, lines, windows }, pantry] = await Promise.all([
    readActivePeriodLines(client, userId, day.date, dateIn(until as string, day.zone)),
    readRecentPantry(client, userId, day.date, "name,confirmed_at,confirmed_grams"),
  ]);
  const keys = focusKeysFrom({
    periods: periods.map((r) => ({ id: r.id, startDate: r.start_date, endDate: r.end_date })),
    lines: lines.map((r) => ({ id: r.id, periodId: r.period_id, name: r.name, checked: r.checked === true, origin: r.origin })),
    checkedWindowLineIds: new Set(windows.map((r) => r.line_id)),
    pantry: pantry.map((r) => ({ name: r.name, confirmedAt: r.confirmed_at, confirmedGrams: r.confirmed_grams })),
    zone: day.zone,
  }).filter((row) => row.to >= day.date);
  return { until, keys };
}
export async function focusRankingFor(client: SupabaseClient, userId: string, date: string,
  now: Date = new Date()): Promise<(FocusRanking & { id: string }) | undefined> {
  if (!recipeAccessEnabled(userId)) return undefined;
  try {
    const day = await focusDay(client, userId, { clientDay: date }, now);
    return focusRankingOn(await readShoppingFocusState(client, userId, day, now), date, now, day.zone);
  } catch (error) { console.warn(`shopping-focus: read failed: ${errMsg(error)}`); return undefined; }
}
export async function resolveFocusEnd(client: SupabaseClient, userId: string, now: Date, day: FocusDay, days?: number): Promise<string> {
  const max = maxFocusEnd(now);
  if (days !== undefined) {
    const requested = new Date(now.getTime() + days * 86_400_000).toISOString();
    return requested > max ? max : requested;
  }
  const { data, error } = await client.from("shopping_periods").select("start_date,end_date,updated_at")
    .eq("user_id", userId).is("deleted_at", null).lte("start_date", day.date).gte("end_date", day.date)
    .order("start_date", { ascending: false }).order("updated_at", { ascending: false }).order("id").limit(52);
  if (error) throw error;
  const rows = ((data ?? []) as { start_date?: unknown; end_date?: unknown; updated_at?: unknown }[])
    .filter((r) => typeof r.start_date === "string" && typeof r.end_date === "string")
    .map((r) => ({ startDate: r.start_date as string, endDate: r.end_date as string, updatedAt: instantOrNull(r.updated_at) }));
  const openEnd = currentShoppingPeriod(rows, day.date)?.endDate;
  const resolved = defaultFocusEnd(now, typeof openEnd === "string" ? openEnd : null, day.zone);
  return resolved > max ? max : resolved;
}
export async function setShoppingFocus(userId: string, until: string | null): Promise<FocusWrite> {
  const msg = "That didn't save. Try again.";
  const answer = await focusRpc("shopping_focus_set", { p_user_id: userId, p_until: until }, msg);
  if (answer.status === "no_settings") throw new HttpError(409, "settings_missing", "Finish setting up your profile first.");
  if (answer.status !== "applied" || typeof answer.actionId !== "string") throw new HttpError(503, "shopping_focus_unavailable", msg);
  return { actionId: answer.actionId, until: instantOrNull(answer.until), previous: instantOrNull(answer.previous) };
}
export async function undoShoppingFocus(userId: string, actionId: string): Promise<FocusUndo> {
  const msg = "That didn't undo. Try again.";
  const answer = await focusRpc("shopping_focus_undo", { p_user_id: userId, p_action_id: actionId }, msg);
  if (answer.status === "undone" || answer.status === "superseded") return { status: answer.status, until: instantOrNull(answer.until) };
  if (answer.status === "no_settings") return { status: "superseded", until: null };
  throw new HttpError(503, "shopping_focus_unavailable", msg);
}
