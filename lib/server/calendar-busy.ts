import "server-only";
/** When a person is busy, asked of Google at the moment the coach needs it. Nothing of the answer is stored or logged. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { OauthTokens } from "@/lib/health/contract";
import { addIsoDays } from "@/lib/server/account-day";
import { HttpError } from "@/lib/server/auth";
import { sealOauth } from "@/lib/server/crypto";
import { askGoogle, assertCalendar, clientForm, expiresAt, TOKEN_URL } from "@/lib/server/google-calendar";
import { openOauthAnyKey } from "@/lib/server/health-tokens";
import { instantAt } from "@/lib/zoned-time";

export const FREE_BUSY_URL = "https://www.googleapis.com/calendar/v3/freeBusy", BUSY_DAYS_MAX = 14;
const BUDGET_MS = 6_000, EARLY_MS = 60_000;
/** `busy` in the clock of the person: "09:00-10:30", or "all day". */
export type BusyDay = { date: string; weekday: string; busy: string[] };
export type BusyTimes = { calendar: "main calendar only"; zone: string; days: BusyDay[] };
type Deps = { fetchFn?: typeof fetch; now?: Date };

// The coach reads these texts and tells the person in its own words.
const unread = () => new HttpError(502, "calendar_unavailable", "Google did not say when they are busy. Go on without the calendar, and tell them that.");
const lost = () => new HttpError(409, "calendar_lost", "Google ended the connection to their calendar. They can connect it again in Settings.");

/** A token that Google takes now. `refused`: the one that it just did not take. */
async function accessToken(admin: SupabaseClient, userId: string, { fetchFn, now = new Date() }: Deps, refused?: string): Promise<string> {
  const { data, error } = await admin.from("calendar_connections").select("oauth,lost_at").eq("user_id", userId).maybeSingle();
  if (error) throw unread();
  const row = data as { oauth: string; lost_at: string | null } | null;
  if (!row) throw new HttpError(404, "calendar_not_connected", "They have not connected a calendar. They can do that in Settings.");
  if (row.lost_at) throw lost();
  let had: OauthTokens;
  try { had = openOauthAnyKey(row.oauth); } catch { throw unread(); }
  if (had.access_token !== refused && Date.parse(had.expires_at) > now.getTime() + EARLY_MS) return had.access_token;
  const res = await askGoogle(TOKEN_URL, { ...clientForm(), grant_type: "refresh_token", refresh_token: had.refresh_token }, fetchFn);
  const body = await res.json().catch(() => null) as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown; error?: unknown } | null;
  // Only the row that was read: a person who connects again at this moment has new tokens.
  const save = (values: { lost_at: string } | { oauth: string }) => admin.from("calendar_connections").update(values).eq("user_id", userId).eq("oauth", row.oauth);
  if (res.status === 400 && body?.error === "invalid_grant") { await save({ lost_at: now.toISOString() }); throw lost(); }
  if (!res.ok || typeof body?.access_token !== "string") throw unread();
  // When this is not saved, the next question asks Google for a new one again.
  await save({ oauth: sealOauth({ access_token: body.access_token, refresh_token: typeof body.refresh_token === "string" ? body.refresh_token : had.refresh_token, expires_at: expiresAt(body.expires_in, now), scope: had.scope }) });
  return body.access_token;
}

const Instant = z.iso.datetime({ offset: true }).transform((at) => Date.parse(at));
const Answer = z.object({ calendars: z.record(z.string(), z.object({ errors: z.array(z.unknown()).optional(), busy: z.array(z.object({ start: Instant, end: Instant })) })) });
type Span = { start: number; end: number };

/** One after the other, without overlaps: 9 to 10 and 9:30 to 11 are 9 to 11. */
const merged = (spans: readonly Span[]): Span[] => spans.filter((s) => s.end > s.start).sort((a, b) => a.start - b.start).reduce<Span[]>((out, next) => {
  const last = out.at(-1);
  return last && next.start <= last.end ? [...out.slice(0, -1), { start: last.start, end: Math.max(last.end, next.end) }] : [...out, next];
}, []);
function busyDay(date: string, spans: readonly Span[], zone: string): BusyDay {
  const start = instantAt(date, "00:00", zone)?.getTime(), end = instantAt(addIsoDays(date, 1), "00:00", zone)?.getTime();
  if (start === undefined || end === undefined) throw unread();
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  // What goes over midnight is on both days.
  const busy = spans.filter((s) => s.start < end && s.end > start).map((s) => s.start <= start && s.end >= end ? "all day"
    : `${s.start <= start ? "00:00" : clock.format(s.start)}-${s.end >= end ? "24:00" : clock.format(s.end)}`);
  return { date, weekday: new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long" }).format(new Date(`${date}T12:00:00Z`)), busy };
}

const isDay = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && addIsoDays(date, 0) === date;
/** `zone` is the one of the turn. The days count from the first to the last, both in it. */
export async function readBusyTimes(admin: SupabaseClient, userId: string, { from, to }: { from: string; to: string }, zone: string, deps: Deps = {}): Promise<BusyTimes> {
  assertCalendar();
  if (!isDay(from) || !isDay(to) || to < from || to > addIsoDays(from, BUSY_DAYS_MAX - 1)) throw new HttpError(400, "bad_range", `Ask for 1 to ${BUSY_DAYS_MAX} days: "from" is the first and "to" is the last.`);
  const start = instantAt(from, "00:00", zone), end = instantAt(addIsoDays(to, 1), "00:00", zone);
  if (!start || !end) throw unread();
  const ask = (token: string) => (deps.fetchFn ?? fetch)(FREE_BUSY_URL, { method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(BUDGET_MS),
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ timeMin: start.toISOString(), timeMax: end.toISOString(), timeZone: zone, items: [{ id: "primary" }] }) }).catch(() => { throw unread(); });
  const token = await accessToken(admin, userId, deps);
  let res = await ask(token);
  if (res.status === 401) res = await ask(await accessToken(admin, userId, deps, token));
  const answer = Answer.safeParse(res.ok ? await res.json().catch(() => null) : null), calendars = Object.values(answer.data?.calendars ?? {});
  // A calendar that Google could not read says nothing about being free.
  if (!calendars.length || calendars.some((c) => c.errors?.length)) throw unread();
  const spans = merged(calendars.flatMap((c) => c.busy)), days = Array.from({ length: BUSY_DAYS_MAX }, (_, i) => addIsoDays(from, i)).filter((date) => date <= to);
  return { calendar: "main calendar only", zone, days: days.map((date) => busyDay(date, spans, zone)) };
}
