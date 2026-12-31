/** What people did for a challenge, counted from the workouts they logged in the app. Read each time, stored nowhere. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { localDateOf } from "@/lib/health/daily";
import { addIsoDays } from "@/lib/server/account-day";
import { chunk, fetchAllRows } from "@/lib/server/paged-read";
import { fail503, mustData, mustOk, pushTo, resolveVisibleProfileIdsStrict, soc, socByKeys, socChunked, type OptInLookupCache } from "@/lib/server/social-store";
import type { ChallengeCount, ChallengeMetricKind, SocialChallengeView } from "@/lib/social/types";

type Did = { user_id: string; start_time: string; tz: string | null; distance_m: number | string | null };
type Part = { challenge_id: string; profile_id: string; shares_count: boolean; joined_at: string };
type Person = { public_profile_id: string; user_id: string; handle: string; display_name: string };
/** The newest challenges of a club that the viewer is in, and the people whose count one of them shows. */
const MOST_COUNTED = 10, MOST_SHOWN = 30, PEOPLE_PER_READ = 10;
const UNREAD = "Could not count the workouts of this challenge.";

/** Only workouts logged in the app. What came from Apple Health or another service is never read here: a row of a service that was
 *  taken away has no source any more, but it still has that service's id. */
async function workoutsOf(admin: SupabaseClient, userIds: readonly string[], from: string, to: string, now: Date): Promise<Did[]> {
  const end = `${addIsoDays(to, 2)}T00:00:00.000Z`, until = now.toISOString() < end ? now.toISOString() : end;
  try {
    return (await Promise.all(chunk(userIds, PEOPLE_PER_READ).map((ids) => fetchAllRows<Did>((first, last) =>
      admin.from("health_workouts").select("user_id,start_time,tz,distance_m").in("user_id", ids)
        .is("source_id", null).is("vendor_workout_id", null).is("deleted_at", null)
        .gte("start_time", `${addIsoDays(from, -1)}T00:00:00.000Z`).lte("start_time", until)
        .order("start_time").order("id").range(first, last))))).flat();
  } catch (error) {
    console.error("challenge workouts read failed", { error: error instanceof Error ? error.message : "unknown" });
    throw fail503(UNREAD);
  }
}
const dayOf = (w: Did): string | null => { try { return localDateOf(w.start_time, w.tz || "UTC"); } catch { return null; } };

/** The count of one person. A workout belongs to the day it began, where it began. */
export function countOf(metric: ChallengeMetricKind, startsOn: string, endsOn: string, workouts: readonly Pick<Did, "start_time" | "tz" | "distance_m">[]): number {
  const inside = workouts.flatMap((w) => { const day = dayOf(w as Did); return day && day >= startsOn && day <= endsOn ? [{ day, m: Number(w.distance_m ?? 0) }] : []; });
  if (metric === "sessions") return inside.length;
  if (metric === "consistency_learning") return new Set(inside.map((w) => w.day)).size;
  return Math.round(inside.reduce((sum, w) => sum + (Number.isFinite(w.m) ? w.m : 0), 0) / 100) / 10;
}

/** Adds the viewer's own count to the challenges they are in, and the counts that other people in the same challenge show.
 *  The caller has checked that the viewer is a member of the club. */
export async function withCounts(admin: SupabaseClient, viewer: { profileId: string; userId: string }, challenges: readonly SocialChallengeView[],
  blockedIds: ReadonlySet<string>, optInCache: OptInLookupCache, now = new Date()): Promise<SocialChallengeView[]> {
  const mine = challenges.filter((c) => c.joined).slice(0, MOST_COUNTED);
  if (!mine.length) return [...challenges];
  const parts = await socChunked<Part>(admin, "challenge_participants", mine.map((c) => c.id), (q, b) =>
    q.select("challenge_id,profile_id,shares_count,joined_at").in("challenge_id", b).order("challenge_id").order("profile_id"), UNREAD);
  const showing = new Map(mine.map((c) => [c.id, parts.filter((p) => p.challenge_id === c.id && p.shares_count === true
    && p.profile_id !== viewer.profileId && !blockedIds.has(p.profile_id))]));
  const visible = await resolveVisibleProfileIdsStrict(admin, [...new Set([...showing.values()].flat().map((p) => p.profile_id))], optInCache);
  for (const [id, list] of showing) {
    showing.set(id, list.filter((p) => visible.has(p.profile_id)).sort((a, b) => a.joined_at.localeCompare(b.joined_at)).slice(0, MOST_SHOWN));
  }
  const ids = [...new Set([...showing.values()].flat().map((p) => p.profile_id))];
  const people = new Map((ids.length ? await socByKeys<Person>(admin, "profiles", ids, (q, b) =>
    q.select("public_profile_id,user_id,handle,display_name").in("public_profile_id", b), UNREAD) : []).map((p) => [p.public_profile_id, p]));
  const from = mine.map((c) => c.startsOn).sort()[0], to = mine.map((c) => c.endsOn).sort().at(-1)!;
  const byUser = new Map<string, Did[]>();
  for (const w of await workoutsOf(admin, [...new Set([viewer.userId, ...[...people.values()].map((p) => p.user_id)])], from, to, now)) pushTo(byUser, w.user_id, w);
  const done = (c: SocialChallengeView, userId: string) => countOf(c.metricKind, c.startsOn, c.endsOn, byUser.get(userId) ?? []);
  return challenges.map((c) => {
    const others = showing.get(c.id);
    if (!others) return c;
    const count: ChallengeCount = {
      done: done(c, viewer.userId), shown: parts.some((p) => p.challenge_id === c.id && p.profile_id === viewer.profileId && p.shares_count === true),
      others: others.flatMap(({ profile_id }) => {
        const who = people.get(profile_id);
        return who ? [{ publicProfileId: profile_id, handle: who.handle, displayName: who.display_name, done: done(c, who.user_id) }] : [];
      }).sort((a, b) => b.done - a.done),
    };
    return { ...c, count };
  });
}

/** Shows or hides the viewer's count. False when they are not in the challenge. */
export async function showCount(admin: SupabaseClient, viewerProfileId: string, challengeId: string, shown: boolean): Promise<boolean> {
  const rows = await mustData(soc(admin, "challenge_participants").update({ shares_count: shown })
    .eq("challenge_id", challengeId).eq("profile_id", viewerProfileId).select("challenge_id"), "Could not save that. Try again.");
  return ((rows ?? []) as unknown[]).length > 0;
}
/** Who leaves Community shows no count when they come back, until they turn it on again. */
export async function hideCounts(admin: SupabaseClient, userId: string): Promise<void> {
  const me = await mustData(soc(admin, "profiles").select("public_profile_id").eq("user_id", userId).maybeSingle(), "Could not hide your challenge counts.") as
    { public_profile_id: string } | null;
  if (me) await mustOk(soc(admin, "challenge_participants").update({ shares_count: false }).eq("profile_id", me.public_profile_id).eq("shares_count", true),
    "Could not hide your challenge counts.");
}
