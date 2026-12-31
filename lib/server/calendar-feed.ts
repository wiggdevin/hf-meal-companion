import "server-only";
/** The private address that a calendar app reads again and again. Whoever has it can read the calendar, so only its hash is stored,
 *  and no log line, error or key of the rate limiter may carry it. What the calendar holds: lib/server/calendar-feed-events.ts. */
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HttpError } from "@/lib/server/auth";
import { feedEvents } from "@/lib/server/calendar-feed-events";
import { isMissingTable } from "@/lib/server/query-helpers";
import { enforceRateLimit } from "@/lib/server/ratelimit";
import { hashToken, toBytea } from "@/lib/server/tokens";

export type FeedStatus = { available: boolean; on: boolean; names: boolean };
/** `path`: the address, without the host. It is in no other answer. */
export type NewFeed = FeedStatus & { path: string };
const TABLE = "calendar_feeds", FILE = /^[A-Za-z0-9_-]{43}\.ics$/;
type Failure = { code?: string } | null;

const notYet = () => new HttpError(503, "unavailable", "A calendar that keeps itself up to date is not available yet.");
const failed = (what: string, cause: Failure) => (isMissingTable(cause) ? notYet() : new HttpError(500, "internal", `The calendar address could not be ${what}.`, { cause }));

/** `available` is false until migration 20270225090000 is applied. */
export async function readFeedStatus(admin: SupabaseClient, userId: string): Promise<FeedStatus> {
  const { data, error } = await admin.from(TABLE).select("show_names").eq("user_id", userId).maybeSingle();
  if (isMissingTable(error)) return { available: false, on: false, names: false };
  if (error) throw failed("read", error);
  return { available: true, on: data !== null, names: data?.show_names === true };
}
/** Turns it on, or puts a new address in place of the old one, which then opens nothing. The choice about names stays. */
export async function newFeedAddress(admin: SupabaseClient, userId: string): Promise<NewFeed> {
  const token = randomBytes(32).toString("base64url");
  const { data, error } = await admin.from(TABLE).upsert({ user_id: userId, token_hash: toBytea(hashToken(token)), created_at: new Date().toISOString() }, { onConflict: "user_id" })
    .select("show_names").single();
  if (error) throw failed("made", error);
  return { available: true, on: true, names: data.show_names === true, path: `/api/calendar/feed/${token}.ics` };
}
export async function setFeedNames(admin: SupabaseClient, userId: string, names: boolean): Promise<FeedStatus> {
  const { data, error } = await admin.from(TABLE).update({ show_names: names }).eq("user_id", userId).select("show_names").maybeSingle();
  if (error) throw failed("changed", error);
  // Another device can have turned it off.
  return { available: true, on: data !== null, names: data?.show_names === true };
}
export async function endFeed(admin: SupabaseClient, userId: string): Promise<FeedStatus> {
  const { error } = await admin.from(TABLE).delete().eq("user_id", userId);
  if (error) throw failed("turned off", error);
  return { available: true, on: false, names: false };
}

/** An account that is gone or locked has no calendar. */
async function isOpen(admin: SupabaseClient, userId: string, now: Date): Promise<boolean> {
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error && error.status !== 404) throw failed("checked", error);
  const user = data?.user;
  return !!user && !user.deleted_at && !(user.banned_until && Date.parse(user.banned_until) > now.getTime());
}
/** What a calendar app gets for `<token>.ics`. Null for an address that is malformed, wrong, old or turned off: the caller cannot tell which. */
export async function readFeed(admin: SupabaseClient, file: string, now = new Date()): Promise<string | null> {
  if (!FILE.test(file)) return null;
  const hash = hashToken(file.slice(0, -".ics".length));
  const { data, error } = await admin.from(TABLE).select("user_id, show_names").eq("token_hash", toBytea(hash)).maybeSingle();
  if (isMissingTable(error)) return null;
  if (error) throw failed("read", error);
  const feed = data as { user_id: string; show_names: boolean } | null;
  if (!feed || !await isOpen(admin, feed.user_id, now)) return null;
  // An address that got around is read by many: that costs this calendar its answers, not the server.
  await enforceRateLimit(`calendar:feed:${feed.user_id}`, 240, 3600);
  return feedEvents(admin, { userId: feed.user_id, names: feed.show_names, id: hash.toString("hex").slice(0, 12) }, now);
}
