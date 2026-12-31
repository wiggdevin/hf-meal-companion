/** What people did for a challenge, counted from the workouts they logged in the app. Read each time, stored nowhere. */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { localDateOf } from "@/lib/health/daily";
import { HttpError } from "@/lib/server/auth";
import { addIsoDays } from "@/lib/server/account-day";
import { chunk, fetchAllRows } from "@/lib/server/paged-read";
import { fail503, getMutualBlockedIds, mustData, mustOk, pushTo, resolveVisibleProfileIdsStrict, soc, socAll, socByKeys, type OptInLookupCache } from "@/lib/server/social-store";
import type { ChallengeCount, SocialChallengeView } from "@/lib/social/types";

type Did = { user_id: string; start_time: string; tz: string | null; distance_m: number | string | null };
type Counted = Pick<SocialChallengeView, "id" | "clubId" | "metricKind" | "startsOn" | "endsOn">;
type Person = { public_profile_id: string; user_id: string; handle: string; display_name: string };
/** The longest a challenge can last, and how long after its end it is still counted. */
export const YEAR_DAYS = 366;
const MOST_SHOWN = 30, PEOPLE_PER_READ = 10, UNREAD = "Could not count the workouts of this challenge.";
const day = (now: Date, off: number) => addIsoDays(now.toISOString().slice(0, 10), off);

/** Whether a challenge has something to count: it began somewhere on earth, and it did not end over a year ago. */
export const isCounted = (c: Pick<Counted, "startsOn" | "endsOn">, now = new Date()) => c.startsOn <= day(now, 1) && c.endsOn >= day(now, -YEAR_DAYS);

/** Only workouts logged in the app. What came from Apple Health or another service is never read here: a row of a service that was
 *  taken away has no source any more, but it still has that service's id. A challenge from before its length had a limit can end in
 *  the year 9999, so the days are held to the ones that can count. */
async function workoutsOf(admin: SupabaseClient, userIds: readonly string[], cs: readonly Counted[], now: Date): Promise<Did[]> {
  const first = [day(now, -2 * YEAR_DAYS), cs.map((c) => c.startsOn).sort()[0]].sort()[1], last = [day(now, 1), cs.map((c) => c.endsOn).sort().at(-1)!].sort()[0];
  const end = `${addIsoDays(last, 2)}T00:00:00.000Z`, until = now.toISOString() < end ? now.toISOString() : end;
  try {
    return (await Promise.all(chunk(userIds, PEOPLE_PER_READ).map((ids) => fetchAllRows<Did>((from, to) =>
      admin.from("health_workouts").select("user_id,start_time,tz,distance_m").in("user_id", ids)
        .is("source_id", null).is("vendor_workout_id", null).is("deleted_at", null)
        .gte("start_time", `${addIsoDays(first, -1)}T00:00:00.000Z`).lte("start_time", until)
        .order("start_time").order("id").range(from, to))))).flat();
  } catch (error) {
    console.error("challenge workouts read failed", { error: error instanceof Error ? error.message : "unknown" });
    throw fail503(UNREAD);
  }
}
const dayOf = (w: Pick<Did, "start_time" | "tz">): string | null => { try { return localDateOf(w.start_time, w.tz || "UTC"); } catch { return null; } };

/** The count of one person. A workout belongs to the day it began, where it began. A distance is never rounded up to a goal. */
export function countOf({ metricKind, startsOn, endsOn }: Pick<Counted, "metricKind" | "startsOn" | "endsOn">, workouts: readonly Pick<Did, "start_time" | "tz" | "distance_m">[]): number {
  const inside = workouts.flatMap((w) => { const on = dayOf(w); return on && on >= startsOn && on <= endsOn ? [{ on, m: Number(w.distance_m ?? 0) }] : []; });
  if (metricKind === "sessions") return inside.length;
  if (metricKind === "consistency_learning") return new Set(inside.map((w) => w.on)).size;
  return Math.floor(inside.reduce((sum, w) => sum + (Number.isFinite(w.m) ? w.m : 0), 0) / 100 + 1e-6) / 10;
}

/** Adds what the viewer did to the challenges they are in. When it cannot be read, the rest of the club still opens. */
export async function withDone(admin: SupabaseClient, userId: string, challenges: readonly SocialChallengeView[], now = new Date()): Promise<SocialChallengeView[]> {
  const mine = challenges.filter((c) => c.joined && isCounted(c, now));
  if (!mine.length) return [...challenges];
  const did = await workoutsOf(admin, [userId], mine, now).catch(() => null);
  return challenges.map((c) => (mine.includes(c) ? { ...c, done: did && countOf(c, did) } : c));
}

/** The counts that other people in this challenge show, the highest first. The caller has checked that the viewer is in the club.
 *  Someone counts here while they show it, are in the club and in Community, and no block stands between them and the viewer. One between
 *  them and `hosts`, who started the club and the challenge, has closed it to them: they are on their way out and cannot hide it here. */
export async function countsOfOthers(admin: SupabaseClient, viewerProfileId: string, challenge: Counted, hosts: readonly string[], blockedIds: ReadonlySet<string>,
  optInCache: OptInLookupCache, now = new Date()): Promise<{ counts: ChallengeCount[]; more: boolean }> {
  const parts = await socAll<{ profile_id: string; shares_count: boolean; joined_at: string }>(admin, "challenge_participants", (q) =>
    q.select("profile_id,shares_count,joined_at").eq("challenge_id", challenge.id).order("profile_id"), UNREAD);
  if (!parts.some((p) => p.profile_id === viewerProfileId)) throw new HttpError(409, "not_in_challenge", "Join this challenge first.");
  const closed = await Promise.all([...new Set(hosts)].filter((id) => id !== viewerProfileId).map((id) => getMutualBlockedIds(admin, id)));
  const showing = parts.filter((p) => p.shares_count === true && p.profile_id !== viewerProfileId && ![blockedIds, ...closed].some((ids) => ids.has(p.profile_id)));
  const ids = showing.map((p) => p.profile_id);
  const [visible, inClub] = await Promise.all([resolveVisibleProfileIdsStrict(admin, ids, optInCache),
    socByKeys<{ profile_id: string }>(admin, "club_members", ids, (q, b) => q.select("profile_id").eq("club_id", challenge.clubId).in("profile_id", b), UNREAD)]);
  const members = new Set(inClub.map((m) => m.profile_id));
  const all = showing.filter((p) => visible.has(p.profile_id) && members.has(p.profile_id)).sort((a, b) => a.joined_at.localeCompare(b.joined_at));
  const first = all.slice(0, MOST_SHOWN);
  if (!first.length || !isCounted(challenge, now)) return { counts: [], more: false };
  const people = await socByKeys<Person>(admin, "profiles", first.map((p) => p.profile_id), (q, b) =>
    q.select("public_profile_id,user_id,handle,display_name").in("public_profile_id", b), UNREAD);
  const byUser = new Map<string, Did[]>();
  for (const w of await workoutsOf(admin, people.map((p) => p.user_id), [challenge], now)) pushTo(byUser, w.user_id, w);
  return { more: all.length > first.length, counts: people.map((p) => ({ publicProfileId: p.public_profile_id, handle: p.handle, displayName: p.display_name,
    done: countOf(challenge, byUser.get(p.user_id) ?? []) })).sort((a, b) => b.done - a.done || a.handle.localeCompare(b.handle)) };
}

export type ShownChoice = { shown: true; key: string } | { shown: false };
/** Shows the viewer's count when `key` is still the one of their last choice, or else hides it. The answer is the next key. Null: they are
 *  not in the challenge, or a newer choice stands. */
export async function saveShown(admin: SupabaseClient, viewerProfileId: string, challengeId: string, choice: ShownChoice): Promise<string | null> {
  const next = randomUUID(), mine = soc(admin, "challenge_participants").update({ shares_count: choice.shown, shares_key: next })
    .eq("challenge_id", challengeId).eq("profile_id", viewerProfileId);
  const rows = await mustData((choice.shown ? mine.eq("shares_key", choice.key) : mine).select("challenge_id"), "Could not save that. Try again.");
  return ((rows ?? []) as unknown[]).length ? next : null;
}
/** Who comes back to Community shows no count until they turn it on again. While they were away, nobody saw it. */
export const hideCounts = (admin: SupabaseClient, profileId: string): Promise<void> =>
  mustOk(soc(admin, "challenge_participants").update({ shares_count: false, shares_key: randomUUID() }).eq("profile_id", profileId),
    "Could not hide your challenge counts.");
